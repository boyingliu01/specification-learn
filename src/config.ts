export interface Clock {
  now(): Date;
}

export interface DingTalkOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scope: string;
  /** Test seam: injected fetch for the OAuth token/userinfo calls. */
  fetchImpl?: typeof fetch;
}

export interface AuthConfig {
  /** HMAC secret for the session cookie; falls back to GATEWAY_SECRET. */
  sessionSecret?: string;
  /** Dev-only login route (/auth/dev-login). Never enabled when NODE_ENV=production. */
  devLogin: boolean;
  ttlSeconds: number;
  cookieSecure: boolean;
  cookieName: string;
  dingtalkOauth?: DingTalkOAuthConfig;
}

export interface AppConfig {
  clock: Clock;
  dbPath: string;
  gatewaySecret?: string;
  retentionDays: number;
  /** Global business timezone (IANA), validated at startup; never user-controlled. */
  timezone: string;
  /** Business day/week boundaries use this timezone. */
  auditSalt: string;
  tombstoneSalt: string;
  random: () => number;
  feynman: { reviewSampleRate: number; maxPerQuestionPerDay: number; minChars: number; maxChars: number };
  scheduler: { dailyTime: string; leaseSeconds: number; retryLimit: number; weeklyLimitDefault: number };
  recheck: { defaultMonths: number; defaultRatio: number; drawWindowDays: number; maxDrawsPerMonth: number };
  dingtalk: {
    webhook?: string;
    fetchImpl?: typeof fetch;
    timeoutMs: number;
    /** Internal-app robot credentials (reuses the OAuth app; outbound robot messages). */
    appKey?: string;
    appSecret?: string;
    robotCode?: string;
    /** Open a DingTalk Stream inbound connection (dedicated robot; single consumer). */
    streamEnabled?: boolean;
  };
  /** Bootstrap users (userId → role) used when no users row exists; env BOOTSTRAP_USERS "uid:role,...". */
  bootstrapUsers: Record<string, string>;
  llmEndpoint?: string;
  llmFetch?: typeof fetch;
  /** 钉钉 OAuth mock callback（默认关闭） */
  dingtalkOauthEnabled?: boolean;
  /** Static web dir (proxy: web/dist). Served only when the directory exists. */
  staticDir?: string;
  /** Public origin for clickable links in notifications (e.g. https://learn.example.com). */
  publicBaseUrl?: string;
  /** Optional bearer token for GET /api/metrics (Prometheus scraping). */
  metricsToken?: string;
  backup: { dir?: string; time: string; retentionDays: number };
  maintenanceRetentionDays: number;
  auditRetentionDays: number;
  /** Embedded browser auth (DingTalk OAuth session cookie + dev login). Optional; gateway signing still works. */
  auth?: AuthConfig;
  limits: {
    maxAnswersPerQuestionPerDay: number;
    importMaxItems: number;
    importMaxBytes: number;
    aggregateMinUsers: number;
  };
}

/** Validate a timezone against the runtime's IANA list; fail fast on invalid values. */
export function validateTimezone(tz: string): string {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone');
    if (Array.isArray(supported) && supported.length > 0 && !supported.includes(tz)) {
      throw new Error(`Unsupported timezone: ${tz}`);
    }
    // also probe formatting (older runtimes may lack supportedValuesOf)
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(0));
    return tz;
  } catch (e) {
    throw new Error(`Invalid APP_TIMEZONE "${tz}": ${(e as Error).message}`);
  }
}

export function requireSecrets(env: NodeJS.ProcessEnv = process.env): { auditSalt: string; tombstoneSalt: string } {
  const allowInsecure = env.ALLOW_INSECURE_SALT === '1';
  let auditSalt = env.AUDIT_SALT;
  let tombstoneSalt = env.TOMBSTONE_SALT;
  if (allowInsecure) {
    auditSalt ??= 'test-audit-salt';
    tombstoneSalt ??= 'test-tombstone-salt';
  }
  if (!auditSalt || !tombstoneSalt) {
    throw new Error('AUDIT_SALT and TOMBSTONE_SALT environment variables are required (set ALLOW_INSECURE_SALT=1 only for tests)');
  }
  return { auditSalt, tombstoneSalt };
}

/** Format a date in the business timezone: YYYY-MM-DD. */
export function businessDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Format a date in the business timezone: HH:mm. */
export function businessTime(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

/** Current ISO week key (YYYY-Www) in the business timezone. */
export function businessWeek(date: Date, timezone: string): string {
  const local = businessDate(date, timezone);
  const d = new Date(`${local}T00:00:00.000Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function parseBoundedDays(name: string, raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer in ${min}..${max}; got "${raw}"`);
  }
  return n;
}

export function parseBootstrapUsers(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const [uid, role] = part.split(':');
    if (uid && role && ['learner', 'editor', 'admin'].includes(role)) out[uid.trim()] = role.trim();
  }
  return out;
}

export const DEFAULT_LIMITS: AppConfig['limits'] = {
  maxAnswersPerQuestionPerDay: 3,
  importMaxItems: 200,
  importMaxBytes: 1024 * 1024,
  aggregateMinUsers: 5,
};

export const DEFAULT_SCHEDULER = { dailyTime: '09:00', leaseSeconds: 300, retryLimit: 2, weeklyLimitDefault: 7 };
export const DEFAULT_RECHECK = { defaultMonths: 3, defaultRatio: 0.15, drawWindowDays: 1, maxDrawsPerMonth: 2 };
export const DEFAULT_FEYNMAN = { reviewSampleRate: 0.1, maxPerQuestionPerDay: 3, minChars: 20, maxChars: 2000 };

export function buildAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const hasOAuth = Boolean(env.DINGTALK_CLIENT_ID && env.DINGTALK_CLIENT_SECRET && env.DINGTALK_REDIRECT_URI);
  const dingtalkOauth: DingTalkOAuthConfig | undefined = hasOAuth
    ? {
        clientId: env.DINGTALK_CLIENT_ID!,
        clientSecret: env.DINGTALK_CLIENT_SECRET!,
        redirectUri: env.DINGTALK_REDIRECT_URI!,
        authorizeUrl: env.DINGTALK_OAUTH_AUTHORIZE_URL ?? 'https://login.dingtalk.com/oauth2/auth',
        tokenUrl: env.DINGTALK_OAUTH_TOKEN_URL ?? 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken',
        userInfoUrl: env.DINGTALK_OAUTH_USERINFO_URL ?? 'https://api.dingtalk.com/v1.0/contact/users/me',
        scope: env.DINGTALK_OAUTH_SCOPE ?? 'openid',
      }
    : undefined;
  return {
    sessionSecret: env.AUTH_SESSION_SECRET ?? env.GATEWAY_SECRET,
    devLogin: env.NODE_ENV !== 'production' && env.AUTH_DEV_LOGIN === '1',
    ttlSeconds: Number(env.AUTH_SESSION_TTL_SECONDS ?? 604800),
    cookieSecure: env.AUTH_COOKIE_SECURE ? env.AUTH_COOKIE_SECURE === '1' : env.NODE_ENV === 'production',
    cookieName: 'sl_session',
    dingtalkOauth,
  };
}

function dingtalkAppEnv(env: NodeJS.ProcessEnv): { appKey?: string; appSecret?: string; robotCode?: string } {
  return {
    appKey: env.DINGTALK_APP_KEY || env.DINGTALK_CLIENT_ID,
    appSecret: env.DINGTALK_APP_SECRET || env.DINGTALK_CLIENT_SECRET,
    robotCode: env.DINGTALK_ROBOT_CODE,
  };
}

function envSecrets(env: NodeJS.ProcessEnv, allowInsecure: boolean): { auditSalt: string; tombstoneSalt: string } {
  return {
    auditSalt: env.AUDIT_SALT ?? (allowInsecure ? 'test-audit-salt' : 'dev-audit-salt'),
    tombstoneSalt: env.TOMBSTONE_SALT ?? (allowInsecure ? 'test-tombstone-salt' : 'dev-tombstone-salt'),
  };
}

function envScheduler(env: NodeJS.ProcessEnv): AppConfig['scheduler'] {
  return { ...DEFAULT_SCHEDULER, dailyTime: env.PUSH_TIME ?? DEFAULT_SCHEDULER.dailyTime };
}

function envPaths(env: NodeJS.ProcessEnv): { dbPath: string; staticDir: string } {
  return { dbPath: env.DB_PATH ?? './learn.db', staticDir: env.WEB_DIR ?? './web/dist' };
}

function envBackup(env: NodeJS.ProcessEnv): AppConfig['backup'] {
  return {
    dir: env.BACKUP_DIR || undefined,
    time: env.BACKUP_TIME || '03:00',
    retentionDays: parseBoundedDays('BACKUP_RETENTION_DAYS', env.BACKUP_RETENTION_DAYS, 7, 1, 365),
  };
}

function envRetention(env: NodeJS.ProcessEnv): { maintenanceRetentionDays: number; auditRetentionDays: number } {
  return {
    maintenanceRetentionDays: parseBoundedDays('MAINTENANCE_RETENTION_DAYS', env.MAINTENANCE_RETENTION_DAYS, 365, 90, 3650),
    auditRetentionDays: parseBoundedDays('AUDIT_RETENTION_DAYS', env.AUDIT_RETENTION_DAYS, 180, 180, 3650),
  };
}

function envBaseConfig(env: NodeJS.ProcessEnv, timezone: string, allowInsecure: boolean): AppConfig {
  return {
    clock: { now: () => new Date() },
    gatewaySecret: env.GATEWAY_SECRET,
    retentionDays: Number(env.RETENTION_DAYS ?? 365),
    timezone,
    ...envSecrets(env, allowInsecure),
    random: Math.random,
    feynman: DEFAULT_FEYNMAN,
    scheduler: envScheduler(env),
    recheck: DEFAULT_RECHECK,
    dingtalk: { webhook: env.DINGTALK_WEBHOOK, timeoutMs: 5000, ...dingtalkAppEnv(env), streamEnabled: env.DINGTALK_STREAM_ENABLED === '1' },
    bootstrapUsers: parseBootstrapUsers(env.BOOTSTRAP_USERS),
    llmEndpoint: env.LLM_ENDPOINT,
    llmFetch: undefined,
    dingtalkOauthEnabled: env.DINGTALK_OAUTH_ENABLED === '1',
    ...envPaths(env),
    ...envRetention(env),
    metricsToken: env.METRICS_TOKEN || undefined,
    publicBaseUrl: env.PUBLIC_BASE_URL ? env.PUBLIC_BASE_URL.trim().replace(/\/+$/, '') : undefined,
    backup: envBackup(env),
    auth: buildAuthConfig(env),
    limits: DEFAULT_LIMITS,
  };
}

export function envConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const tz = overrides.timezone ?? process.env.APP_TIMEZONE ?? 'Asia/Shanghai';
  validateTimezone(tz);
  const allowInsecure = process.env.ALLOW_INSECURE_SALT === '1';
  return { ...envBaseConfig(process.env, tz, allowInsecure), ...overrides };
}

/** Deterministic test clock. */
export function fixedClock(iso: string): Clock & { advanceDays(days: number): void; set(iso: string): void } {
  let current = new Date(iso);
  return {
    now: () => new Date(current),
    advanceDays(days: number) {
      current = new Date(current.getTime() + days * 86400000);
    },
    set(iso2: string) {
      current = new Date(iso2);
    },
  };
}
