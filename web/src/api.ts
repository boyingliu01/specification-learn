import { getIdentity, clearIdentity } from './state.js';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'ApiError'; }
}

export interface ApiClientOpts {
  base?: string;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

export function createApi(opts: ApiClientOpts = {}) {
  const base = opts.base ?? '';
  const fetchImpl = opts.fetchImpl ?? fetch;
  async function request<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    const id = getIdentity();
    const headers: Record<string, string> = {
      ...(id ? { 'x-user-id': id.user_id, 'x-role': id.role } : {}),
      ...extra,
    };
    if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json';
    const res = await fetchImpl(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 || res.status === 403) {
      clearIdentity();
      opts.onUnauthorized?.();
      let serverMsg = '';
      try { const j = await res.json() as { error?: string }; serverMsg = j.error ?? ''; } catch { /* ignore */ }
      throw new ApiError(res.status, serverMsg || (res.status === 401 ? '未登录或签名无效' : '无权限'));
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json() as { error?: string }; if (j.error) msg = j.error; } catch { /* ignore */ }
      throw new ApiError(res.status, msg);
    }
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('text/csv')) return (await res.text()) as unknown as T;
    return (await res.json()) as T;
  }
  return {
    get: <T>(path: string, extra?: Record<string, string>) => request<T>('GET', path, undefined, extra),
    post: <T>(path: string, body?: unknown, extra?: Record<string, string>) => request<T>('POST', path, body, extra),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
    patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
    del: <T>(path: string) => request<T>('DELETE', path),
    rawText: async (path: string): Promise<string> => {
      const id = getIdentity();
      const res = await fetchImpl(base + path, { headers: id ? { 'x-user-id': id.user_id, 'x-role': id.role } : {} });
      if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
      return res.text();
    },
  };
}

export const api = createApi({ onUnauthorized: () => { location.hash = '#/login'; } });

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
