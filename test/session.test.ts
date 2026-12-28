import { describe, expect, it } from 'vitest';
import { parseCookies, serializeCookie, signSession, verifySession } from '../src/auth/session.js';

const NOW = new Date('2026-12-29T00:00:00.000Z');

describe('session cookie sign/verify', () => {
  it('signs and verifies a session', () => {
    const value = signSession('u1', 'secret', 3600, NOW);
    const parsed = verifySession(value, 'secret', NOW);
    expect(parsed).toMatchObject({ userId: 'u1' });
  });
  it('rejects tampering, wrong secret and expiry', () => {
    const value = signSession('u1', 'secret', 60, NOW);
    expect(verifySession(`${value}x`, 'secret', NOW)).toBeNull();
    expect(verifySession(value, 'other', NOW)).toBeNull();
    expect(verifySession(value, 'secret', new Date(NOW.getTime() + 61_000))).toBeNull();
    expect(verifySession('garbage', 'secret', NOW)).toBeNull();
  });
  it('parses and serializes cookies', () => {
    expect(parseCookies('a=1; b=hello%20world; bad')).toEqual({ a: '1', b: 'hello world' });
    expect(parseCookies(undefined)).toEqual({});
    const c = serializeCookie('sl_session', 'v', { maxAge: 10, httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(c).toContain('sl_session=v');
    expect(c).toContain('Max-Age=10');
    expect(c).toContain('HttpOnly');
    expect(c).toContain('Secure');
    expect(c).toContain('SameSite=Lax');
    expect(c).toContain('Path=/');
    expect(serializeCookie('x', '', { maxAge: 0 })).toContain('Max-Age=0');
  });
});
