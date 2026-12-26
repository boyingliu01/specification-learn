export interface Clock {
  now(): Date;
}

export interface AppConfig {
  clock: Clock;
  dbPath: string;
  gatewaySecret?: string;
  retentionDays: number;
  limits: {
    maxAnswersPerQuestionPerDay: number;
    importMaxItems: number;
    importMaxBytes: number;
    aggregateMinUsers: number;
  };
}

export const DEFAULT_LIMITS: AppConfig['limits'] = {
  maxAnswersPerQuestionPerDay: 3,
  importMaxItems: 200,
  importMaxBytes: 1024 * 1024,
  aggregateMinUsers: 3,
};

export function envConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    clock: { now: () => new Date() },
    dbPath: process.env.DB_PATH ?? './learn.db',
    gatewaySecret: process.env.GATEWAY_SECRET,
    retentionDays: Number(process.env.RETENTION_DAYS ?? 365),
    limits: DEFAULT_LIMITS,
    ...overrides,
  };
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
