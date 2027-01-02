import type { AppConfig } from '../config.js';
import { businessDate, businessTime } from '../config.js';
import type { NotificationService } from '../services/notification-service.js';
import { dailyQuestionMessage, reminderMessage, recheckMessage } from '../notifier/template.js';
import type { PracticeService } from '../services/practice-service.js';
import type { BackupService } from '../services/backup-service.js';
import type { ChatService } from '../services/chat-service.js';
import type {
  SchedulerRunRepository, UserPreferenceRepository, ExamPassRepository, ExamDrawRepository,
  RecheckScheduleRepository, RecheckRepository, QuestionRepository, AuditRepository, MemoryRepository,
  UserDeletedRepository, NotificationLogRepository, IdempotencyRepository, NonceRepository,
} from '../storage/repositories.js';

export interface SchedulerDeps {
  config: AppConfig;
  notifications: NotificationService;
  practice: PracticeService;
  runs: SchedulerRunRepository;
  preferences: UserPreferenceRepository;
  examPasses: ExamPassRepository;
  draws: ExamDrawRepository;
  schedules: RecheckScheduleRepository;
  rechecks: RecheckRepository;
  questions: QuestionRepository;
  audit: AuditRepository;
  memory: MemoryRepository;
  deleted: UserDeletedRepository;
  notificationLog: NotificationLogRepository;
  idempotency: IdempotencyRepository;
  nonces: NonceRepository;
  subscriptions?: import('../storage/repositories.js').ReportSubscriptionRepository;
  maintenance?: import('../services/maintenance-service.js').MaintenanceService;
  backup?: BackupService;
  chat?: ChatService;
}

export interface RunResult {
  task: string;
  skipped?: boolean;
  reason?: string;
  sent: number;
  skippedUsers: number;
  failed: number;
}

export class Scheduler {
  private busy = new Set<string>();

  constructor(private readonly deps: SchedulerDeps) {}

  private async withLease(task: 'daily' | 'due' | 'recheck' | 'weekly', run: () => Promise<RunResult>): Promise<RunResult> {
    const { config, runs, audit } = this.deps;
    const now = config.clock.now();
    const localDate = businessDate(now, config.timezone);
    if (this.busy.has(task)) return { task, skipped: true, reason: 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
    this.busy.add(task);
    try {
      const lease = new Date(now.getTime() + config.scheduler.leaseSeconds * 1000).toISOString();
      const claimed = runs.claim(task, localDate, now.toISOString(), lease);
      if (!claimed) {
        const existing = runs.get(task, localDate);
        return { task, skipped: true, reason: existing?.status === 'success' ? 'done' : 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
      }
      try {
        const result = await run();
        const noop = result.sent === 0 && result.failed === 0;
        if (noop) {
          // Nothing happened (e.g. before push_time) → release the lease so later triggers can run.
          runs.release(task, localDate);
          return result;
        }
        runs.finish(task, localDate, 'success', result, config.clock.now().toISOString());
        audit.append('scheduler', `scheduler.${task}`, task, { localDate, sent: result.sent, skipped: result.skippedUsers, failed: result.failed }, config.clock.now().toISOString());
        return result;
      } catch (e) {
        runs.finish(task, localDate, 'failed', { error: (e as Error).message }, config.clock.now().toISOString());
        audit.append('scheduler', `scheduler.${task}.failed`, task, { localDate, error: (e as Error).message }, config.clock.now().toISOString());
        throw e;
      }
    } finally {
      this.busy.delete(task);
    }
  }

  async runDaily(): Promise<RunResult> {
    return this.withLease('daily', async () => {
      const { config, preferences, deleted, notificationLog } = this.deps;
      const now = config.clock.now();
      const today = businessDate(now, config.timezone);
      const time = businessTime(now, config.timezone);
      let sent = 0; let skippedUsers = 0; let failed = 0;
      for (const pref of preferences.all()) {
        if (!pref.pushEnabled) { skippedUsers += 1; continue; }
        if (deleted.isDeleted(pref.userId)) { skippedUsers += 1; continue; }
        if (time < pref.pushTime) { skippedUsers += 1; continue; }
        if (notificationLog.existsSent(pref.userId, 'daily', today)) { skippedUsers += 1; continue; }
        const todayQuestions = this.deps.practice.today(pref.userId, 1);
        const q = todayQuestions.questions[0];
        if (!q) { skippedUsers += 1; continue; }
        const question = this.deps.questions.get(q.id);
        if (!question) { skippedUsers += 1; continue; }
        const msg = dailyQuestionMessage(pref.userId, question, today);
        const res = await this.deps.notifications.send({ userId: msg.userId, kind: msg.kind, title: msg.title, body: msg.body, link: msg.link }, { audit: false });
        if (res.status === 'sent') {
          this.deps.chat?.startDaily(pref.userId, question.id);
          sent += 1;
        } else if (res.status === 'skipped') skippedUsers += 1;
        else failed += 1;
      }
      return { task: 'daily', sent, skippedUsers, failed };
    });
  }

  async runDue(): Promise<RunResult> {
    return this.withLease('due', async () => {
      const { config, memory, deleted, idempotency, nonces } = this.deps;
      const now = config.clock.now();
      const cutoff = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
      idempotency.purgeOlderThan(cutoff);
      nonces.purgeExpired(now.toISOString());
      let sent = 0; let skippedUsers = 0; let failed = 0;
      const all = memory.all();
      for (const state of all) {
        if (deleted.isDeleted(state.userId)) continue;
        if (new Date(state.dueAt).getTime() > now.getTime()) continue;
        const msg = reminderMessage(state.userId, 1);
        const res = await this.deps.notifications.send({ userId: msg.userId, kind: msg.kind, title: msg.title, body: msg.body, link: msg.link }, { audit: false });
        if (res.status === 'sent') sent += 1; else if (res.status === 'skipped') skippedUsers += 1; else failed += 1;
      }
      return { task: 'due', sent, skippedUsers, failed };
    });
  }

  private pickRecheckQuestions(localMonth: string, userId: string): string[] {
    const { draws, questions, config } = this.deps;
    const prevIds = new Set(draws.byLocalMonth(localMonth).filter((d) => d.userId === userId).flatMap((d) => d.questionIds));
    const pool = questions.list({ status: 'published' }).filter((q) => q.type !== 'feynman' && !prevIds.has(q.id));
    if (pool.length === 0) return [];
    const mustKnow = pool.filter((q) => q.mustKnow);
    const chosen = shuffle(mustKnow.length > 0 ? mustKnow : pool, config.random).slice(0, 3);
    return chosen.map((q) => q.id);
  }

  private recheckEligible(localMonth: string, userId: string): boolean {
    if (this.deps.deleted.isDeleted(userId)) return false;
    if (this.deps.draws.activeFor(localMonth, userId)) return false;
    return this.deps.draws.countForMonth(localMonth, userId) < this.deps.config.recheck.maxDrawsPerMonth;
  }

  private async sendRecheckMessage(
    userId: string, taskId: number, questionIds: string[],
  ): Promise<'sent' | 'skipped' | 'failed'> {
    const firstQuestion = this.deps.questions.get(questionIds[0] ?? '');
    const msg = recheckMessage(userId, questionIds.length, taskId, firstQuestion);
    const res = await this.deps.notifications.send(
      { userId, kind: msg.kind, title: msg.title, body: msg.body, link: msg.link }, { audit: false },
    );
    if (res.status === 'sent') {
      this.deps.chat?.startRecheck(userId, taskId, questionIds);
      return 'sent';
    }
    if (res.status === 'skipped') return 'skipped';
    return 'failed';
  }

  private async processRecheckUser(localMonth: string, userId: string, now: Date): Promise<'sent' | 'skipped' | 'failed'> {
    const { draws, rechecks } = this.deps;
    if (!this.recheckEligible(localMonth, userId)) return 'skipped';
    const questionIds = this.pickRecheckQuestions(localMonth, userId);
    if (questionIds.length === 0) return 'skipped';
    const drawId = draws.insert(localMonth, userId, questionIds, now.toISOString());
    if (drawId === null) return 'skipped';
    const taskId = rechecks.insert({ userId, scheduledAt: now.toISOString(), status: 'pending', questionIds, createdAt: now.toISOString() });
    const outcome = await this.sendRecheckMessage(userId, taskId, questionIds);
    if (outcome === 'failed') draws.setStatus(drawId, 'invalid');
    return outcome;
  }

  async runRecheck(): Promise<RunResult> {
    return this.withLease('recheck', async () => {
      const { config, schedules } = this.deps;
      const now = config.clock.now();
      const localMonth = businessDate(now, config.timezone).slice(0, 7);
      let sent = 0; let skippedUsers = 0; let failed = 0;
      for (const schedule of schedules.pendingDue(now.toISOString())) {
        for (const userId of schedule.pickedUsers) {
          const outcome = await this.processRecheckUser(localMonth, userId, now);
          if (outcome === 'sent') sent += 1;
          else if (outcome === 'skipped') skippedUsers += 1;
          else failed += 1;
        }
        schedules.markExecuted(schedule.id);
      }
      return { task: 'recheck', sent, skippedUsers, failed };
    });
  }

  /**
   * Weekly report notification (v11): aggregate the previous ISO week
   * [weekStart, weekStart+7d) where weekStart = Monday of localDate - 7d, and
   * send only to weekly subscribers (enabled + push_enabled). Business date is
   * weekStart, so the same week cannot be sent twice.
   */
  private async sendWeeklyToSubscriber(sub: { userId: string }, weekStart: string, startIso: string, endIso: string): Promise<'sent' | 'skipped' | 'failed'> {
    const { preferences, deleted, notificationLog, practice, notifications } = this.deps;
    const userId = sub.userId;
    if (deleted.isDeleted(userId)) return 'skipped';
    const pref = preferences.get(userId);
    if (pref && !pref.pushEnabled) return 'skipped';
    if (notificationLog.existsSent(userId, 'weekly', weekStart)) return 'skipped';
    const all = practice.attemptsInWindow(userId, startIso, endIso);
    const total = all.length;
    const correct = all.filter((a) => a.correct).length;
    const rate = total === 0 ? 0 : Math.round((correct / total) * 1000) / 10;
    const progress = practice.quickProgress(userId);
    const body = `上周答题 ${total} 题，正确率 ${rate}%，连续打卡 ${progress.streakDays} 天，到期 ${progress.dueCount} 题`;
    const res = await notifications.send(
      { userId, kind: 'weekly', title: '上周学习周报', body, link: '/#/learn' },
      { actor: 'scheduler', audit: false, businessDate: weekStart },
    );
    if (res.status === 'sent') return 'sent';
    if (res.status === 'skipped') return 'skipped';
    return 'failed';
  }

  async runWeekly(): Promise<RunResult> {
    const { config, subscriptions } = this.deps;
    const now = config.clock.now();
    const localDate = businessDate(now, config.timezone);
    const monday = mondayOfLocal(localDate);
    const weekStart = addDays(monday, -7);
    const weekEnd = monday;
    return this.withLease('weekly', async () => {
      let sent = 0; let skippedUsers = 0; let failed = 0;
      if (!subscriptions) return { task: 'weekly', sent, skippedUsers, failed };
      const startIso = localDayStartUtc(weekStart, config.timezone);
      const endIso = localDayStartUtc(weekEnd, config.timezone);
      for (const sub of subscriptions.all()) {
        if (!sub.enabled || sub.frequency !== 'weekly') { skippedUsers += 1; continue; }
        const outcome = await this.sendWeeklyToSubscriber(sub, weekStart, startIso, endIso);
        if (outcome === 'sent') sent += 1;
        else if (outcome === 'skipped') skippedUsers += 1;
        else failed += 1;
      }
      return { task: 'weekly', sent, skippedUsers, failed };
    });
  }

  /** Scheduled retention cleanup (same semantics as the admin cleanup endpoint, actor='scheduler'). */
  async runCleanup(): Promise<RunResult> {
    const { config, runs, maintenance } = this.deps;
    if (!maintenance) return { task: 'cleanup', sent: 0, skippedUsers: 0, failed: 0 };
    const now = config.clock.now();
    const localDate = businessDate(now, config.timezone);
    if (this.busy.has('cleanup')) return { task: 'cleanup', skipped: true, reason: 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
    this.busy.add('cleanup');
    try {
      const lease = new Date(now.getTime() + config.scheduler.leaseSeconds * 1000).toISOString();
      const claimed = runs.claim('cleanup', localDate, now.toISOString(), lease);
      if (!claimed) {
        const existing = runs.get('cleanup', localDate);
        return { task: 'cleanup', skipped: true, reason: existing?.status === 'success' ? 'done' : 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
      }
      const out = maintenance.cleanup({
        retention_days: config.maintenanceRetentionDays, audit_retention_days: config.auditRetentionDays,
        dry_run: false, actor: 'scheduler',
      });
      if (!out.ok) {
        runs.finish('cleanup', localDate, 'failed', out, config.clock.now().toISOString());
        return { task: 'cleanup', sent: 0, skippedUsers: 0, failed: 1 };
      }
      runs.finish('cleanup', localDate, 'success', out.value, config.clock.now().toISOString());
      return { task: 'cleanup', sent: 0, skippedUsers: 0, failed: 0 };
    } finally {
      this.busy.delete('cleanup');
    }
  }

  /** Scheduled SQLite online backup (enabled when BACKUP_DIR is configured). */
  async runBackup(): Promise<RunResult> {
    const { config, runs, audit, backup } = this.deps;
    if (!backup || !config.backup.dir) return { task: 'backup', skipped: true, reason: 'not_configured', sent: 0, skippedUsers: 0, failed: 0 };
    const now = config.clock.now();
    if (businessTime(now, config.timezone) < config.backup.time) return { task: 'backup', skipped: true, reason: 'before_time', sent: 0, skippedUsers: 0, failed: 0 };
    if (this.busy.has('backup')) return { task: 'backup', skipped: true, reason: 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
    const localDate = businessDate(now, config.timezone);
    this.busy.add('backup');
    try {
      const lease = new Date(now.getTime() + config.scheduler.leaseSeconds * 1000).toISOString();
      const claimed = runs.claim('backup', localDate, now.toISOString(), lease);
      if (!claimed) {
        const existing = runs.get('backup', localDate);
        return { task: 'backup', skipped: true, reason: existing?.status === 'success' ? 'done' : 'in_flight', sent: 0, skippedUsers: 0, failed: 0 };
      }
      try {
        const result = await backup.run(now);
        runs.finish('backup', localDate, 'success', result, config.clock.now().toISOString());
        audit.append('scheduler', 'scheduler.backup', 'backup', { localDate, file: result.file, bytes: result.bytes, removed: result.removed }, config.clock.now().toISOString());
        return { task: 'backup', sent: 0, skippedUsers: 0, failed: 0 };
      } catch (e) {
        runs.finish('backup', localDate, 'failed', { error: (e as Error).message }, config.clock.now().toISOString());
        audit.append('scheduler', 'scheduler.backup.failed', 'backup', { localDate, error: (e as Error).message }, config.clock.now().toISOString());
        throw e;
      }
    } finally {
      this.busy.delete('backup');
    }
  }

  async runAll(): Promise<RunResult[]> {
    return [await this.runDaily(), await this.runDue(), await this.runRecheck()];
  }

  status(): unknown {
    return { runs: this.deps.runs.list(20) };
  }
}

function shuffle<T>(arr: T[], random: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}


function mondayOfLocal(date: string): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d.toISOString().slice(0, 10);
}
function addDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** UTC instant of 00:00 in the given IANA timezone for a YYYY-MM-DD date. */
function localDayStartUtc(date: string, timezone: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const midnightUtc = Date.UTC(y!, m! - 1, d!, 0, 0, 0);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(midnightUtc));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  // offset = localWallClock - utcInstant → the local midnight instant is midnightUtc - offset
  const offset = asUtc - midnightUtc;
  return new Date(midnightUtc - offset).toISOString();
}
