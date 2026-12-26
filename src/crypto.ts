import crypto from 'node:crypto';

/** Keyed HMAC-SHA256 digest of a user id (tombstone key / pseudonym). Irreversible without the salt. */
export function hmacUser(salt: string, userId: string): string {
  return crypto.createHmac('sha256', salt).update(userId).digest('hex').slice(0, 32);
}

/** Recursively rewrite any string value that contains userId → alias. */
export function rewriteUserValues<T>(value: T, userId: string, alias: string): T {
  if (typeof value === 'string') return (value === userId ? alias : value.split(userId).join(alias)) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => rewriteUserValues(v, userId, alias)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = rewriteUserValues(v, userId, alias);
    return out as T;
  }
  return value;
}
