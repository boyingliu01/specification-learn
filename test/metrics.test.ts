import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders } from '../src/auth/auth.js';

function create(metricsToken?: string) {
  const clock = fixedClock('2026-12-26T00:00:00.000Z');
  const built = buildApp({
    config: {
      clock, dbPath: ':memory:', gatewaySecret: 'test-secret',
      auditSalt: 'test-audit-salt', tombstoneSalt: 'test-tombstone-salt',
      timezone: 'Asia/Shanghai', random: () => 0,
      bootstrapUsers: { admin: 'admin' }, metricsToken,
    },
  });
  return { built, clock };
}

describe('metrics endpoint', () => {
  it('rejects unauthenticated requests when no metrics token is configured', async () => {
    const { built } = create();
    try {
      const res = await built.app.inject({ method: 'GET', url: '/api/metrics' });
      expect(res.statusCode).toBe(401);
    } finally {
      await built.app.close(); built.db.close();
    }
  });

  it('accepts a bearer metrics token and emits Prometheus text', async () => {
    const { built } = create('scrape-secret');
    try {
      const res = await built.app.inject({
        method: 'GET', url: '/api/metrics', headers: { authorization: 'Bearer scrape-secret' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/plain');
      expect(res.body).toContain('learn_up 1');
      expect(res.body).toContain('learn_http_requests_total');
      expect(res.body).toContain('learn_scheduler_runs_total');
      expect(res.body).toMatch(/learn_build_info\{version="[^"]+"\} 1/);
      const wrong = await built.app.inject({
        method: 'GET', url: '/api/metrics', headers: { authorization: 'Bearer wrong' },
      });
      expect(wrong.statusCode).toBe(401);
    } finally {
      await built.app.close(); built.db.close();
    }
  });

  it('accepts an admin gateway signature without a metrics token', async () => {
    const { built, clock } = create();
    try {
      const target = '/api/metrics';
      const headers = createSignedHeaders({
        secret: 'test-secret', userId: 'admin', role: 'admin', method: 'GET', target, body: '', ts: clock.now().getTime(),
      });
      const res = await built.app.inject({ method: 'GET', url: target, headers });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('learn_users_total');
    } finally {
      await built.app.close(); built.db.close();
    }
  });
});
