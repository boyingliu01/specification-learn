import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bundledChromium = path.join(os.homedir(), '.cache/ms-playwright/chromium-1228/chrome-linux64/chrome');
const executablePath = process.env.PW_CHROMIUM_PATH ?? (fs.existsSync(bundledChromium) ? bundledChromium : undefined);

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3100',
    headless: true,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'node ../dist/server.js',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
    env: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3100',
      DB_PATH: ':memory:',
      WEB_DIR: '../web/dist',
      AUTH_DEV_LOGIN: '1',
      AUTH_SESSION_SECRET: 'e2e-session-secret',
      AUTH_COOKIE_SECURE: '0',
      BOOTSTRAP_USERS: 'admin:admin,editor:editor,alice:learner',
      AUDIT_SALT: 'e2e-audit-salt',
      TOMBSTONE_SALT: 'e2e-tombstone-salt',
    },
  },
});
