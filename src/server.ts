import { buildApp } from './app.js';
import { requireSecrets } from './config.js';
import { startSchedulerLoop } from './scheduler/loop.js';
import { startDingTalkStream } from './notifier/dingtalk-stream.js';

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

const { app, scheduler, chat, config } = buildApp();
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
const hasSecret = Boolean(process.env.GATEWAY_SECRET);
if (!hasSecret) {
  console.warn('[learn-service] GATEWAY_SECRET 未配置：仅允许本机回环地址访问（开发模式）');
}
// In-process scheduler (production defaults to every 60s; set SCHEDULER_INTERVAL_SECONDS=0 to disable).
const intervalSeconds = Number(process.env.SCHEDULER_INTERVAL_SECONDS ?? (process.env.NODE_ENV === 'production' ? '60' : '0'));
if (Number.isFinite(intervalSeconds) && intervalSeconds > 0) {
  const loop = startSchedulerLoop({
    scheduler,
    intervalMs: intervalSeconds * 1000,
    onError: (e) => console.error('[learn-service] scheduler tick failed:', e),
  });
  app.addHook('onClose', async () => { loop.stop(); });
  console.log(`[learn-service] in-process scheduler enabled every ${intervalSeconds}s`);
}

if (config.dingtalk.streamEnabled) {
  const appKey = config.dingtalk.appKey;
  const appSecret = config.dingtalk.appSecret;
  if (appKey && appSecret) {
    const stream = startDingTalkStream({
      clientId: appKey,
      clientSecret: appSecret,
      onMessage: (message) => chat.handleInbound(message),
      onError: (error) => console.error('[learn-service] DingTalk Stream error:', error),
    });
    app.addHook('onClose', async () => { stream.stop(); });
    console.log('[learn-service] DingTalk Stream inbound enabled');
  } else {
    console.warn('[learn-service] DINGTALK_STREAM_ENABLED=1 but robot app credentials are missing; Stream not started');
  }
}

app.listen({ host, port }).then((addr) => {
  console.log(`[learn-service] listening on ${addr}`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
