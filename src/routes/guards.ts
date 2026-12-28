// @no-test-required: route registration glue exercised by API integration tests (test/*.test.ts)
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '../auth/auth.js';

export const requireRole = (roles: Role[]) => async (request: FastifyRequest, reply: FastifyReply) => {
  if (!request.identity) return reply.code(401).send({ error: '未认证' });
  if (!roles.includes(request.identity.role)) return reply.code(403).send({ error: '权限不足' });
  return undefined;
};

export const selfOrAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
  const { user_id } = request.params as { user_id: string };
  if (!request.identity) return reply.code(401).send({ error: '未认证' });
  if (request.identity.userId !== user_id && request.identity.role !== 'admin') {
    return reply.code(404).send({ error: '用户不存在' });
  }
  return undefined;
};
