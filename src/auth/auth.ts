import crypto from 'node:crypto';

export type Role = 'learner' | 'editor' | 'admin';
export interface Identity {
  userId: string;
  role: Role;
}

export const ROLES: Role[] = ['learner', 'editor', 'admin'];

export function timingSafeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Build the canonical signature string (length-prefixed). */
export function signaturePayload(parts: {
  method: string;
  target: string;
  ts: string;
  nonce: string;
  userId: string;
  role: string;
  body: string;
}): string {
  const p = (label: string, value: string) => `${label}:${Buffer.byteLength(value, 'utf8')}:${value}`;
  return [
    p('method', parts.method),
    p('target', parts.target),
    p('ts', parts.ts),
    p('nonce', parts.nonce),
    p('uid', parts.userId),
    p('role', parts.role),
    p('body', parts.body),
  ].join('\n');
}

export function sign(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export interface SignatureCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Verify `x-gateway-sig: v1.<ts>.<nonce>.<hmac>` against the request.
 * - |now - ts| <= 60s
 * - HMAC-SHA256 matches (constant-time)
 * - nonce not replayed (repo claims it)
 */
export function verifyGatewaySignature(args: {
  header: string | undefined;
  method: string;
  target: string;
  userId: string | undefined;
  role: string | undefined;
  body: string;
  secret: string | undefined;
  previousSecret?: string;
  now: Date;
  claimNonce: (nonce: string, expiresAt: string) => boolean;
}): SignatureCheck {
  const { header, method, target, userId, role, body, secret, previousSecret, now, claimNonce } = args;
  if (!header) return { ok: false, reason: 'missing signature' };
  const parts = header.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return { ok: false, reason: 'bad signature format' };
  const [, ts, nonce, hmac] = parts;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now.getTime() - tsNum) > 60_000) return { ok: false, reason: 'timestamp out of window' };
  if (!nonce || nonce.length > 128) return { ok: false, reason: 'bad nonce' };
  if (!secret) return { ok: false, reason: 'gateway secret not configured' };
  if (!userId || !role) return { ok: false, reason: 'missing identity' };
  const payload = signaturePayload({ method, target, ts: ts!, nonce: nonce!, userId, role, body });
  const expected = sign(payload, secret!);
  const previous = previousSecret ? sign(payload, previousSecret) : null;
  if (!timingSafeEqual(hmac!, expected) && !(previous && timingSafeEqual(hmac!, previous))) {
    return { ok: false, reason: 'signature mismatch' };
  }
  if (!claimNonce(nonce!, new Date(now.getTime() + 120_000).toISOString())) {
    return { ok: false, reason: 'nonce replay' };
  }
  return { ok: true };
}

/** Test helper: sign a request for the test gateway secret. */
export function createSignedHeaders(args: {
  secret: string;
  userId: string;
  role: Role;
  method: string;
  target: string;
  body: string;
  ts?: number;
  nonce?: string;
}) {
  const ts = String(args.ts ?? Date.now());
  const nonce = args.nonce ?? crypto.randomBytes(8).toString('hex');
  const payload = signaturePayload({
    method: args.method, target: args.target, ts, nonce, userId: args.userId, role: args.role, body: args.body,
  });
  const hmac = sign(payload, args.secret);
  return {
    'x-user-id': args.userId,
    'x-role': args.role,
    'x-gateway-sig': `v1.${ts}.${nonce}.${hmac}`,
  };
}
