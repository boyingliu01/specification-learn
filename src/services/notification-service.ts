import type { AppConfig } from '../config.js';
import { businessDate as businessDateOf, businessTime, businessWeek } from '../config.js';
import type { Notifier, NotificationKind, NotificationMessage, SendResult } from '../notifier/types.js';
import type {
  NotificationLogRepository, UserPreferenceRepository, AuditRepository, UserDeletedRepository,
} from '../storage/repositories.js';
import { validateLink } from '../http/link.js';

export interface NotificationServiceDeps {
  notifier: Notifier;
  log: NotificationLogRepository;
  preferences: UserPreferenceRepository;
  audit: AuditRepository;
  deleted: UserDeletedRepository;
  config: AppConfig;
}

export interface SendOutcome {
  status: 'sent' | 'skipped' | 'failed';
  error?: string;
  id?: number | null;
}

export class NotificationService {
  constructor(private readonly deps: NotificationServiceDeps) {}

  private quietHit(quietHours: string | null, now: Date): boolean {
    if (!quietHours) return false;
    const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(quietHours);
    if (!m) return false;
    const [, sh, sm, eh, em] = m;
    const time = businessTime(now, this.deps.config.timezone);
    const start = `${sh}:${sm}`;
    const end = `${eh}:${em}`;
    if (start <= end) return time >= start && time < end;
    return time >= start || time < end;
  }

  /** Build a validated notification message; throws on invalid link/shape. */
  validateMessage(msg: { userId: string; kind: NotificationKind; title: string; body: string; link?: string }): NotificationMessage {
    if (!msg.userId) throw new Error('user_id 必填');
    if (!['daily', 'recheck', 'reminder', 'system', 'weekly'].includes(msg.kind)) throw new Error('kind 非法');
    if (typeof msg.title !== 'string' || msg.title.length === 0 || msg.title.length > 120) throw new Error('title 长度应为 1-120');
    if (typeof msg.body !== 'string' || msg.body.length === 0 || msg.body.length > 2000) throw new Error('body 长度应为 1-2000');
    if (msg.link !== undefined) {
      const v = validateLink(msg.link);
      if (!v.ok) throw new Error(v.error);
    }
    return { userId: msg.userId, kind: msg.kind, title: msg.title, body: msg.body, link: msg.link };
  }

  /**
   * Send a notification with all protections:
   * - deleted users never receive notifications (skipped)
   * - push_enabled=false → skipped
   * - quiet_hours → skipped (retryable later)
   * - already sent same kind/business day → skipped(already_sent)
   * - weekly_limit hard cap → skipped(weekly_limit)
   * - max retry attempts per day → failed (terminal)
   */
  async send(
    raw: { userId: string; kind: NotificationKind; title: string; body: string; link?: string },
    opts: { actor?: string; audit?: boolean; skipPreference?: boolean; businessDate?: string } = {},
  ): Promise<SendOutcome> {
    const { config, log, preferences, deleted, notifier } = this.deps;
    let message: NotificationMessage;
    try {
      message = this.validateMessage(raw);
    } catch (e) {
      return { status: 'failed', error: (e as Error).message };
    }
    const now = config.clock.now();
    const localDate = opts.businessDate ?? businessDateOf(now, config.timezone);
    const createdAt = now.toISOString();
    const payload = { title: message.title, body: message.body, link: message.link };

    if (deleted.isDeleted(message.userId)) {
      return this.record(message, localDate, 'skipped', 'user_deleted', payload, createdAt);
    }
    const pref = preferences.get(message.userId);
    if (!opts.skipPreference) {
      if (pref && !pref.pushEnabled) {
        return this.record(message, localDate, 'skipped', 'push_disabled', payload, createdAt);
      }
      if (this.quietHit(pref?.quietHours ?? null, now)) {
        return this.record(message, localDate, 'skipped', 'quiet_hours', payload, createdAt);
      }
    }
    const limit = pref?.weeklyLimit ?? config.scheduler.weeklyLimitDefault;
    if (log.countSentSince(message.userId, weekStartIso(now)) >= limit) {
      return this.record(message, localDate, 'skipped', 'weekly_limit', payload, createdAt);
    }
    if (log.countFailed(message.userId, message.kind, localDate) >= config.scheduler.retryLimit) {
      return this.record(message, localDate, 'failed', 'retry_exhausted', payload, createdAt);
    }

    // Claim the (user, kind, business_date) slot atomically before the external call (prevents double-send races).
    const pendingId = log.insert({
      userId: message.userId, channel: notifier.channel, kind: message.kind, businessDate: localDate,
      payload, status: 'pending', error: null, createdAt,
    });
    if (pendingId === null) {
      // Either a row is in flight (pending) or already sent.
      const existingKind = log.byUser(message.userId, 5).find((r) => r.kind === message.kind && r.businessDate === localDate);
      if (existingKind?.status === 'sent') {
        return { status: 'skipped', error: 'already_sent' };
      }
      return { status: 'skipped', error: 'in_flight' };
    }

    const result: SendResult = await notifier.send(message);
    this.deps.audit.append(opts.actor ?? 'system', 'notification.send', message.userId, { kind: message.kind, title: message.title, channel: notifier.channel }, createdAt);
    if (result.ok) {
      log.updateStatus(pendingId, 'sent', null);
      return { status: 'sent', id: pendingId };
    }
    // Unknown delivery state: release the claim (could be retried later); explicit failure: mark failed.
    if (result.failureClass === 'unknown') {
      log.updateStatus(pendingId, 'failed', result.error ?? 'unknown');
    } else {
      log.updateStatus(pendingId, 'failed', result.error ?? 'send_failed');
    }
    return { status: 'failed', error: result.error ?? 'send_failed', id: pendingId };
  }

  private record(
    message: NotificationMessage, businessDate: string, status: string, error: string | null, payload: unknown, createdAt: string,
  ): SendOutcome {
    const id = this.deps.log.insert({
      userId: message.userId, channel: this.deps.notifier.channel, kind: message.kind, businessDate,
      payload, status, error, createdAt,
    });
    return { status: status as SendOutcome['status'], error: error ?? undefined, id };
  }
}

function weekStartIso(now: Date): string {
  // Monday 00:00 UTC of the current week; weekly_limit window.
  const d = new Date(now.getTime());
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

export { businessWeek };
