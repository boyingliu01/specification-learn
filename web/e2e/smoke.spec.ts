import { expect, test } from '@playwright/test';

// Smoke e2e (requires a running server + built web/dist). Not run by unit test scripts.
test('health endpoint responds', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
});

test('SPA shell loads', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).toBeVisible();
});
