#!/usr/bin/env node
/**
 * Opt-in live DingTalk smoke test (not run in CI).
 *
 * Mode selection (DINGTALK_SMOKE_MODE=auto|dws|direct, default auto):
 * - WSL: use the Windows `dws` CLI through cmd.exe. WSL itself has no direct
 *   DingTalk connectivity in this environment; `%APPDATA%\npm\dws.cmd` (or
 *   DWS_WINDOWS_CMD) is already authenticated on Windows.
 * - Direct (Linux server/container or non-WSL): validate app credentials via
 *   gettoken and, when DINGTALK_ROBOT_CODE + DINGTALK_SMOKE_UNION_ID are set,
 *   resolve the user and send one 1:1 robot message.
 *
 * dws mode is read-only: it runs `version`, `auth status` and `chat bot search`.
 * Sending a message via dws is a user-confirmed operation; do it manually with
 * `dws chat message send-by-bot` after reviewing the recipient and content.
 * Exit: 0 ok, 1 API failure, 2 missing config.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const appKey = process.env.DINGTALK_APP_KEY || process.env.DINGTALK_CLIENT_ID;
const appSecret = process.env.DINGTALK_APP_SECRET || process.env.DINGTALK_CLIENT_SECRET;
const robotCode = process.env.DINGTALK_ROBOT_CODE;
const smokeUnionId = process.env.DINGTALK_SMOKE_UNION_ID;
const baseOapi = process.env.DINGTALK_OAPI_BASE || 'https://oapi.dingtalk.com';
const baseApi = process.env.DINGTALK_API_BASE || 'https://api.dingtalk.com';

function isWsl() {
  try {
    return /microsoft|wsl/i.test(fs.readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

const DWS_INTEROP_RETRIES = 3;
const DWS_INTEROP_RETRY_MS = 300;
const DWS_TIMEOUT_MS = 60000;
const DWS_STDERR_TAIL = 500;

function shouldRetryDws(result, attempt) {
  if (attempt >= DWS_INTEROP_RETRIES - 1) return false;
  if (result?.error) return true;
  return result?.status !== 0 && String(result?.stderr || '').includes('UtilAcceptVsock');
}

function windowsCmdAndDws() {
  const cmd = process.env.DINGTALK_WINDOWS_CMD
    || (fs.existsSync('/mnt/c/Windows/System32/cmd.exe') ? '/mnt/c/Windows/System32/cmd.exe' : 'cmd.exe');
  const dws = process.env.DWS_WINDOWS_CMD || '%APPDATA%\\npm\\dws.cmd';
  return { cmd, dws };
}

function throwDwsFailure(result, args) {
  if (result?.error) throw new Error(`cannot launch Windows dws: ${result.error.message}`);
  if (result?.status === 0) return;
  const detail = `${result?.stdout || ''}${result?.stderr || ''}`.trim().slice(-DWS_STDERR_TAIL);
  throw new Error(`dws ${args.join(' ')} exited ${result?.status ?? 'unknown'}${detail ? `: ${detail}` : ''}`);
}

function runWindowsDws(args) {
  const { cmd, dws } = windowsCmdAndDws();
  const command = `${dws} ${args.join(' ')}`;
  const cwd = fs.existsSync('/mnt/c/Windows') ? '/mnt/c/Windows' : process.cwd();
  let result;
  for (let attempt = 0; attempt < DWS_INTEROP_RETRIES; attempt += 1) {
    result = spawnSync(cmd, ['/d', '/c', command], {
      cwd, encoding: 'utf8', timeout: DWS_TIMEOUT_MS, windowsHide: true,
    });
    if (!shouldRetryDws(result, attempt)) break;
    // WSL interop can occasionally fail to accept the vsock connection; retry.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, DWS_INTEROP_RETRY_MS);
  }
  throwDwsFailure(result, args);
  return result?.stdout || '';
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: dws output is not valid JSON`);
  }
}

async function runDwsSmoke() {
  const version = parseJson(runWindowsDws(['version', '--format', 'json']), 'version');
  console.log(`✓ Windows dws reachable (version ${version.version || 'unknown'})`);
  const auth = parseJson(runWindowsDws(['auth', 'status', '--format', 'json']), 'auth status');
  if (!auth.authenticated || !auth.token_valid) {
    throw new Error('dws is not authenticated or token is invalid; run `dws auth login` in Windows');
  }
  console.log('✓ dws authenticated and token valid');
  const bots = parseJson(runWindowsDws(['chat', 'bot', 'search', '--format', 'json']), 'chat bot search');
  console.log(`✓ dws chat API reachable (${Array.isArray(bots.robotList) ? bots.robotList.length : 0} robot(s) visible)`);
  console.log('ℹ WSL mode only verifies dws access; use `dws chat message send-by-bot` manually after confirming recipient/content.');
}

async function jsonOrThrow(res, label) {
  let body = {};
  try { body = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
  if (body.errcode !== undefined && body.errcode !== 0) throw new Error(`${label} errcode ${body.errcode}: ${body.errmsg ?? ''}`);
  return body;
}

async function runDirectSmoke() {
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

async function main() {
  const requested = process.env.DINGTALK_SMOKE_MODE || 'auto';
  const mode = requested === 'auto' ? (isWsl() ? 'dws' : 'direct') : requested;
  if (!['dws', 'direct'].includes(mode)) throw new Error(`unknown DINGTALK_SMOKE_MODE: ${requested}`);
  if (mode === 'dws') return runDwsSmoke();
  return runDirectSmoke();
}

main().catch((err) => {
  console.error(`✗ DingTalk smoke failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
