import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

export const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'";

/** Resolve a request path to a file under staticDir, or null when unsafe/missing. */
export function resolveStaticFile(staticDir: string, urlPath: string, root: string): { file: string; mime: string } | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('..') || decoded.includes('\0')) return null;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some((s) => s.startsWith('.') || s === '..' || s === '.')) return null;
  if (segments.length === 0) return null;
  const base = path.resolve(root, staticDir);
  const candidate = path.resolve(base, ...segments);
  if (candidate !== base && !candidate.startsWith(base + path.sep)) return null;
  let real: string;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  const realBase = fs.realpathSync(base);
  if (real !== realBase && !real.startsWith(realBase + path.sep)) return null;
  try {
    const st = fs.statSync(real);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  const ext = path.extname(real).toLowerCase();
  return { file: real, mime: MIME[ext] ?? 'application/octet-stream' };
}

export function registerStatic(app: FastifyInstance, opts: { staticDir: string; root: string }): boolean {
  const base = path.resolve(opts.root, opts.staticDir);
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return false;
  const indexFile = path.join(base, 'index.html');
  if (!fs.existsSync(indexFile)) return false;

  const sendFile = (reply: any, file: string, mime: string, cache: string) => {
    reply.header('content-type', mime);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', cache);
    return reply.send(fs.readFileSync(file));
  };

  app.get('/', async (_req, reply) => {
    if (!fs.existsSync(indexFile)) return reply.code(404).send({ error: '未找到前端' });
    reply.header('content-security-policy', CSP);
    return sendFile(reply, indexFile, MIME['.html']!, 'no-cache');
  });

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    app.route({ method, url: '/', handler: async (_req, reply) => reply.code(405).send({ error: 'method_not_allowed' }) });
    app.route({ method, url: '/assets/*', handler: async (_req, reply) => reply.code(405).send({ error: 'method_not_allowed' }) });
  }

  app.get('/assets/*', async (req, reply) => {
    const p = (req.params as { '*': string })['*'];
    const resolved = resolveStaticFile(opts.staticDir, `/assets/${p}`, opts.root);
    if (!resolved) return reply.code(404).send({ error: '未找到文件' });
    reply.header('x-content-type-options', 'nosniff');
    // Vite assets carry a content hash: cache forever
    return sendFile(reply, resolved.file, resolved.mime, 'public, max-age=31536000, immutable');
  });

  return true;
}
