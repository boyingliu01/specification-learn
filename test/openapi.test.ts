import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { load as loadYaml } from 'js-yaml';
const ROOT = path.resolve(__dirname, '..');

function sourceRoutes(): Set<string> {
  const files = ['src/app.ts', ...fs.readdirSync(path.join(ROOT, 'src/routes'))
    .filter((f) => f.endsWith('.ts')).map((f) => `src/routes/${f}`)];
  const found = new Set<string>();
  const re = /app\.(get|post|put|patch|delete|head)\(\s*'([^']+)'/g;
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const url = match[2]!.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      found.add(`${match[1]!.toUpperCase()} ${url}`);
    }
  }
  return found;
}

describe('OpenAPI documentation', () => {
  it('is a valid OpenAPI 3 document covering every registered API route', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'docs/openapi.yaml'), 'utf8');
    const doc = loadYaml(raw) as {
      openapi?: string;
      info?: { title?: string; version?: string };
      paths?: Record<string, Record<string, unknown>>;
      components?: { securitySchemes?: Record<string, unknown> };
    };
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.info?.title).toBeTruthy();
    expect(doc.paths).toBeTruthy();
    expect(doc.components?.securitySchemes?.sessionCookie).toBeTruthy();

    const operations = new Set<string>();
    for (const [url, methods] of Object.entries(doc.paths ?? {})) {
      for (const method of Object.keys(methods)) {
        operations.add(`${method.toUpperCase()} ${url}`);
      }
    }
    const missing = [...sourceRoutes()].filter((route) => !operations.has(route));
    expect(missing).toEqual([]);
    expect(operations.size).toBeGreaterThanOrEqual(80);
  });

  it('declares every path parameter as a required parameter', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'docs/openapi.yaml'), 'utf8');
    const doc = loadYaml(raw) as { paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string; required?: boolean }> }>> };
    for (const [url, methods] of Object.entries(doc.paths)) {
      const names = [...url.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      for (const [method, op] of Object.entries(methods)) {
        for (const name of names) {
          const p = (op.parameters ?? []).find((x) => x.in === 'path' && x.name === name);
          expect(p, `${method.toUpperCase()} ${url} must declare path parameter ${name}`).toBeTruthy();
          expect(p?.required).toBe(true);
        }
      }
    }
  });
});
