/** Strict same-origin relative link validation (see design §13). */
const ALLOWED = /^\/[A-Za-z0-9/_\-.,?=&#]*$/;

export function validateLink(raw: unknown): { ok: true; link: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: false, error: 'link 为空' };
  if (typeof raw !== 'string') return { ok: false, error: 'link 必须为字符串' };
  if (raw.length === 0 || raw.length > 512) return { ok: false, error: 'link 长度非法' };
  let decoded = raw;
  let previous = '';
  let steps = 0;
  try {
    while (decoded !== previous && steps < 5) {
      previous = decoded;
      decoded = decodeURIComponent(decoded);
      steps += 1;
    }
  } catch {
    return { ok: false, error: 'link 编码非法' };
  }
  if (decoded !== previous) return { ok: false, error: 'link 编码层数过多' };
  if (!decoded.startsWith('/')) return { ok: false, error: 'link 必须以 / 开头' };
  if (decoded.startsWith('//')) return { ok: false, error: 'link 禁止协议相对地址' };
  if (!ALLOWED.test(decoded)) return { ok: false, error: 'link 含非法字符' };
  const segments = decoded.split('/').slice(1);
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') return { ok: false, error: 'link 路径段非法' };
  }
  if (/[\r\n\u0000-\u001f]/.test(decoded)) return { ok: false, error: 'link 含控制字符' };
  return { ok: true, link: raw };
}
