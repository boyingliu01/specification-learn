import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { ALLOW_INSECURE_SALT: '1' },
    include: ['test/**/*.test.ts'],
  },
});
