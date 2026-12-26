import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { IdempotencyRepository } from '../storage/repositories.js';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const TTL_MS = 24 * 3600 * 1000;

export function hashBody(raw: unknown): string {
  const canonical = JSON.stringify(sortKeys(raw));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]));
  }
  return value;
}

export interface IdempotencyOutcome {
  hit: boolean;
  replay?: string;
  error?: { status: number; message: string };
}

/**
 * Enforce idempotency for state-mutating requests.
 * Returns { hit:true, replay } when a stored response exists for the same (user, route, key, bodyHash).
 */
export function checkIdempotency(args: {
  repo: IdempotencyRepository;
  request: FastifyRequest;
  reply: FastifyReply;
  userId: string;
  route: string;
  bodyHash: string;
  required: boolean;
  now: Date;
}): IdempotencyOutcome {
  const { repo, request, reply, userId, route, bodyHash, required, now } = args;
  const key = request.headers['idempotency-key'];
  const keyStr = Array.isArray(key) ? key[0] : key;
  if (!keyStr) {
    if (required) {
      reply.code(400).send({ error: '缺少 Idempotency-Key 请求头' });
      return { hit: true, error: { status: 400, message: 'missing' } };
    }
    return { hit: false };
  }
  if (!KEY_PATTERN.test(keyStr)) {
    reply.code(400).send({ error: 'Idempotency-Key 格式非法' });
    return { hit: true, error: { status: 400, message: 'bad key' } };
  }
  const existing = repo.get(userId, route, keyStr);
  if (existing) {
    const age = now.getTime() - new Date(existing.createdAt).getTime();
    if (age <= TTL_MS) {
      if (existing.bodyHash !== bodyHash) {
        reply.code(409).send({ error: 'Idempotency-Key 已用于不同请求体' });
        return { hit: true, error: { status: 409, message: 'payload mismatch' } };
      }
      if (existing.inFlight || existing.responseJson === null) {
        reply.code(409).send({ error: '相同 Idempotency-Key 的请求正在处理中' });
        return { hit: true, error: { status: 409, message: 'in flight' } };
      }
      reply.code(200).send(JSON.parse(existing.responseJson));
      return { hit: true, replay: existing.responseJson };
    }
    repo.delete(userId, route, keyStr);
  }
  if (!repo.insertInFlight(userId, route, keyStr, bodyHash, now.toISOString())) {
    reply.code(409).send({ error: '相同 Idempotency-Key 的请求正在处理中' });
    return { hit: true, error: { status: 409, message: 'in flight' } };
  }
  return { hit: false };
}

export function completeIdempotency(repo: IdempotencyRepository, request: FastifyRequest, userId: string, route: string, response: unknown): void {
  const key = request.headers['idempotency-key'];
  const keyStr = Array.isArray(key) ? key[0] : key;
  if (!keyStr || !KEY_PATTERN.test(keyStr)) return;
  repo.complete(userId, route, keyStr, JSON.stringify(response));
}
