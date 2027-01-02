// @no-test-required: covered by test/chat.test.ts integration and unit cases
import type { ChatInboundMessage } from './chat-format.js';

interface StreamConnectionToken {
  endpoint: string;
  ticket: string;
}

interface StreamFrame {
  type?: string;
  headers?: { messageId?: string; topic?: string };
  data?: string;
}

interface SocketLike {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  send(data: string): void;
  close(): void;
}

type SocketCtor = new (url: string) => SocketLike;

export interface DingTalkStreamOptions {
  clientId: string;
  clientSecret: string;
  onMessage: (message: ChatInboundMessage) => void | Promise<void>;
  onError?: (error: unknown) => void;
  fetchImpl?: typeof fetch;
}

export interface DingTalkStreamHandle {
  stop(): void;
}

function getSocketCtor(): SocketCtor {
  const ctor = (globalThis as unknown as { WebSocket?: SocketCtor }).WebSocket;
  if (!ctor) throw new Error('WebSocket is not available in this runtime');
  return ctor;
}

async function openConnection(opts: DingTalkStreamOptions): Promise<StreamConnectionToken> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl('https://api.dingtalk.com/v1.0/gateway/connections/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: opts.clientId,
      clientSecret: opts.clientSecret,
      subscriptions: [{ topic: '/v1.0/im/bot/messages/get', type: 'CALLBACK' }],
      ua: 'bot',
    }),
  });
  if (!res.ok) throw new Error(`DingTalk stream connection open failed: HTTP ${res.status}`);
  const body = (await res.json()) as { endpoint?: string; ticket?: string };
  if (!body.endpoint || !body.ticket) throw new Error('DingTalk stream token missing endpoint/ticket');
  return { endpoint: body.endpoint, ticket: body.ticket };
}

function eventText(event: unknown): string {
  const data = (event as { data?: unknown } | null)?.data;
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') return String(data);
  return '';
}

function extractMessageText(data: Record<string, unknown>): string {
  const text = data.text as { content?: unknown } | undefined;
  if (text && typeof text.content === 'string') return text.content;
  if (typeof data.content === 'string') return data.content;
  const markdown = data.markdown as { text?: unknown } | undefined;
  if (markdown && typeof markdown.text === 'string') return markdown.text;
  return '';
}

export function parseDingTalkBotFrame(frame: StreamFrame): ChatInboundMessage | undefined {
  if (typeof frame.data !== 'string' || !frame.data) return undefined;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(frame.data) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const staffUserId = typeof data.senderStaffId === 'string' ? data.senderStaffId : '';
  const text = extractMessageText(data).trim();
  const messageId = frame.headers?.messageId;
  if (!staffUserId || !text || !messageId) return undefined;
  return { messageId, staffUserId, text };
}

function handleFrame(socket: SocketLike, event: unknown, opts: DingTalkStreamOptions): void {
  let frame: StreamFrame;
  try {
    frame = JSON.parse(eventText(event)) as StreamFrame;
  } catch {
    return;
  }
  const messageId = frame.headers?.messageId;
  if (!messageId) return;
  socket.send(JSON.stringify({ code: 200, headers: { messageId }, message: 'OK', data: '{}' }));
  if (frame.type && frame.type !== 'CALLBACK') return;
  const inbound = parseDingTalkBotFrame(frame);
  if (!inbound) return;
  Promise.resolve(opts.onMessage(inbound)).catch((error) => opts.onError?.(error));
}

export function startDingTalkStream(opts: DingTalkStreamOptions): DingTalkStreamHandle {
  let stopped = false;
  let socket: SocketLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    attempts = Math.min(attempts + 1, 10);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, 1000 * attempts);
  };

  const connect = async (): Promise<void> => {
    if (stopped) return;
    try {
      const token = await openConnection(opts);
      if (stopped) return;
      const current = new (getSocketCtor())(`${token.endpoint}?ticket=${encodeURIComponent(token.ticket)}`);
      socket = current;
      current.addEventListener('open', () => {
        attempts = 0;
        console.log('[dingtalk-stream] connected');
      });
      current.addEventListener('message', (event) => handleFrame(current, event, opts));
      current.addEventListener('error', (error) => opts.onError?.(error));
      current.addEventListener('close', () => {
        if (socket === current) socket = null;
        scheduleReconnect();
      });
    } catch (error) {
      opts.onError?.(error);
      scheduleReconnect();
    }
  };

  void connect();
  return {
    stop() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      try {
        socket?.close();
      } catch {
        /* ignore close errors */
      }
      socket = null;
    },
  };
}
