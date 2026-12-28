import { readFileSync } from 'node:fs';

let cached: string | null = null;

/** Product version read from package.json (works from src/ and dist/). */
export function appVersion(): string {
  if (cached) return cached;
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    cached = pkg.version ?? '0.0.0';
  } catch {
    cached = '0.0.0';
  }
  return cached;
}

export const APP_VERSION = appVersion();
