# E2E (Playwright)

Smoke e2e — requires:
1. `npm run build:web` (web/dist)
2. backend running (`npm run dev` or `node dist/server.js`) with `WEB_DIR=web/dist`
3. `cd web && npx playwright install chromium` once, then `npx playwright test`

Not part of `npm test` (unit/integration). CI can run it when a browser is available.
