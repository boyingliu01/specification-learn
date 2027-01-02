import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSchedulerTick, startSchedulerLoop } from '../src/scheduler/loop.js';

function stubScheduler() {
  const calls: string[] = [];
  return {
    calls,
    s: {
      runAll: vi.fn(async () => { calls.push('all'); return []; }),
      runWeekly: vi.fn(async () => { calls.push('weekly'); return { task: 'weekly', sent: 0, skippedUsers: 0, failed: 0 }; }),
      runCleanup: vi.fn(async () => { calls.push('cleanup'); return { task: 'cleanup', sent: 0, skippedUsers: 0, failed: 0 }; }),
      runBackup: vi.fn(async () => { calls.push('backup'); return { task: 'backup', sent: 0, skippedUsers: 0, failed: 0 }; }),
    },
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('scheduler loop', () => {
  it('runSchedulerTick runs all → weekly → cleanup → backup', async () => {
    const { s, calls } = stubScheduler();
    await runSchedulerTick(s as never);
    expect(calls).toEqual(['all', 'weekly', 'cleanup', 'backup']);
  });
  it('startSchedulerLoop ticks on the interval and stops cleanly; errors are reported', async () => {
    vi.useFakeTimers();
    const { s } = stubScheduler();
    s.runAll.mockRejectedValueOnce(new Error('boom'));
    const onError = vi.fn();
    const loop = startSchedulerLoop({ scheduler: s as never, intervalMs: 1000, onError });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.runAll).toHaveBeenCalledTimes(2);
    loop.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.runAll).toHaveBeenCalledTimes(2);
  });
});
