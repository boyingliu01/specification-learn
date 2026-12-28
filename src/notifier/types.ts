export type NotificationKind = 'daily' | 'recheck' | 'reminder' | 'system' | 'weekly';

export interface NotificationMessage {
  userId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link?: string;
}

export interface SendResult {
  ok: boolean;
  error?: string;
  /** 'unknown' = delivery state unclear (timeout/network); 'definitely_failed' = explicit rejection. */
  failureClass?: 'unknown' | 'definitely_failed';
}

export interface Notifier {
  channel: string;
  send(msg: NotificationMessage): Promise<SendResult>;
}
