import { buildApp } from './app.js';
import { requireSecrets } from './config.js';

// Production startup must have real salts; tests inject them via config overrides.
requireSecrets();

// v7: production must have the gateway secret (the only identity source the API trusts).
if (process.env.NODE_ENV === 'production' && !process.env.GATEWAY_SECRET) {
  console.error('[learn-service] NODE_ENV=production requires GATEWAY_SECRET; refusing to start');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && process.env.HOST && process.env.HOST !== '127.0.0.1' && process.env.HOST !== 'localhost') {
  console.warn('[learn-service] production HOST should bind loopback/internal VIP behind the gateway');
}

const { app } = buildApp();
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
const hasSecret = Boolean(process.env.GATEWAY_SECRET);
if (!hasSecret) {
  console.warn('[learn-service] GATEWAY_SECRET 未配置：仅允许本机回环地址访问（开发模式）');
}
app.listen({ host, port }).then((addr) => {
  console.log(`[learn-service] listening on ${addr}`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
