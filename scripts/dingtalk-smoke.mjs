#!/usr/bin/env node
/**
 * Opt-in live DingTalk smoke test (not run in CI).
 *
 * Validates real app credentials by obtaining an oapi access token and, when
 * DINGTALK_ROBOT_CODE + DINGTALK_SMOKE_UNION_ID are set, resolving the user and
 * sending one 1:1 robot message. Exit: 0 ok, 1 API failure, 2 missing config.
 */
const appKey = process.env.DINGTALK_APP_KEY || process.env.DINGTALK_CLIENT_ID;
const appSecret = process.env.DINGTALK_APP_SECRET || process.env.DINGTALK_CLIENT_SECRET;
const robotCode = process.env.DINGTALK_ROBOT_CODE;
const smokeUnionId = process.env.DINGTALK_SMOKE_UNION_ID;
const baseOapi = process.env.DINGTALK_OAPI_BASE || 'https://oapi.dingtalk.com';
const baseApi = process.env.DINGTALK_API_BASE || 'https://api.dingtalk.com';

async function jsonOrThrow(res, label) {
  let body = {};
  try { body = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
  if (body.errcode !== undefined && body.errcode !== 0) throw new Error(`${label} errcode ${body.errcode}: ${body.errmsg ?? ''}`);
  return body;
}

async function main() {
  if (!appKey || !appSecret) {
    console.error('Missing DINGTALK_APP_KEY/DINGTALK_APP_SECRET (or DINGTALK_CLIENT_ID/SECRET); set env to run live smoke.');
    process.exit(2);
  }
  const tokenRes = await fetch(`${baseOapi}/gettoken?appkey=${encodeURIComponent(appKey)}&appsecret=${encodeURIComponent(appSecret)}`);
  const tokenBody = await jsonOrThrow(tokenRes, 'gettoken');
  if (!tokenBody.access_token) throw new Error('gettoken: missing access_token');
  console.log('✓ DingTalk app credentials valid (access_token obtained)');
  if (!robotCode || !smokeUnionId) {
    console.log('ℹ DINGTALK_ROBOT_CODE or DINGTALK_SMOKE_UNION_ID not set; skipped user lookup / robot send.');
    return;
  }
  const resolveRes = await fetch(`${baseOapi}/topapi/v2/user/getbyunionid?access_token=${encodeURIComponent(tokenBody.access_token)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unionid: smokeUnionId }),
  });
  const resolveBody = await jsonOrThrow(resolveRes, 'getbyunionid');
  const staffUserId = resolveBody.result?.userid;
  if (!staffUserId) throw new Error('getbyunionid: userid not found');
  console.log(`✓ unionId resolved to staff userid ${staffUserId}`);
  const sendRes = await fetch(`${baseApi}/v1.0/robot/oToMessages/batchSend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-acs-dingtalk-access-token': tokenBody.access_token },
    body: JSON.stringify({
      robotCode, userIds: [staffUserId], msgKey: 'sampleMarkdown',
      msgParam: JSON.stringify({ title: '规范学习助手联调', text: '### 规范学习助手联调\n\n真实钉钉机器人通道验证成功。' }),
    }),
  });
  await jsonOrThrow(sendRes, 'batchSend');
  console.log('✓ DingTalk robot 1:1 message sent');
}

main().catch((err) => {
  console.error(`✗ DingTalk smoke failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
