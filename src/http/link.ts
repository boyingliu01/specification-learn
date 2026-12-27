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

/** Parse from/to (YYYY-MM-DD or ISO) into a UTC instant range for audit filtering, by business day. */
export function auditRange(
  config: { timezone: string },
  fromRaw: string | undefined,
  toRaw: string | undefined,
): { fromIso?: string; toIsoExclusive?: string; error?: string } {
  const parse = (v: string): Date | undefined => {
    const d = new Date(v.length === 10 ? `${v}T00:00:00.000+08:00` : v);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  void config;
  let fromIso: string | undefined;
  let toIsoExclusive: string | undefined;
  if (fromRaw) {
    const d = parse(fromRaw);
    if (!d) return { error: 'from 格式非法' };
    fromIso = d.toISOString();
  }
  if (toRaw) {
    const d = parse(toRaw);
    if (!d) return { error: 'to 格式非法' };
    // inclusive day end -> exclusive next day +1 for date-only, or +1ms for ISO
    const end = toRaw.length === 10 ? new Date(d.getTime() + 86400000) : new Date(d.getTime() + 1);
    toIsoExclusive = end.toISOString();
  }
  return { fromIso, toIsoExclusive };
}
