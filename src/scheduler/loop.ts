import type { Scheduler } from './scheduler.js';

export interface SchedulerLoop {
  stop(): void;
}

/** One scheduler tick: daily push, due reminders, recheck, weekly report, cleanup, backup. */
export async function runSchedulerTick(scheduler: Scheduler): Promise<void> {
  await scheduler.runAll();
  await scheduler.runWeekly();
  await scheduler.runCleanup();
  await scheduler.runBackup();
}

/**
 * Start the in-process scheduler loop (no external cron needed).
 * The timer is unref'd so it never keeps a process alive on its own.
 */
export function startSchedulerLoop(opts: { scheduler: Scheduler; intervalMs: number; onError?: (e: unknown) => void }): SchedulerLoop {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runSchedulerTick(opts.scheduler);
    } catch (e) {
      opts.onError?.(e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, Math.max(1000, opts.intervalMs));
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}
