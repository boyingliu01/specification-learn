/** Pure SM-2 scheduling model (ladder-based, see design §5). */

export interface MemoryState {
  userId: string;
  questionId: string;
  ease: number;
  intervalDays: number;
  dueAt: string;
  streak: number;
  lastResult: boolean | null;
  lastReviewedAt: string | null;
  passed: boolean;
}

export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3.0;
export const STREAK_LADDER = [1, 3, 7, 14, 30, 90];
export const MAX_INTERVAL_DAYS = 365;
export const WRONG_RETRY_DAYS = 3;

export function initialMemory(userId: string, questionId: string, now: Date): MemoryState {
  return {
    userId,
    questionId,
    ease: INITIAL_EASE,
    intervalDays: 0,
    dueAt: now.toISOString(),
    streak: 0,
    lastResult: null,
    lastReviewedAt: null,
    passed: false,
  };
}

export interface Sm2Result {
  ease: number;
  intervalDays: number;
  dueAt: string;
  streak: number;
  passed: boolean;
}

/** Next interval (days) for a correct answer given the new streak and current interval. */
export function nextInterval(streak: number, currentInterval: number): number {
  const ladder = streak <= STREAK_LADDER.length ? STREAK_LADDER[streak - 1]! : Math.round(currentInterval * 1.5);
  return Math.min(MAX_INTERVAL_DAYS, Math.max(1, ladder));
}

export function clampEase(ease: number, delta: number): number {
  return Math.min(MAX_EASE, Math.max(MIN_EASE, ease + delta));
}

/**
 * Apply SM-2 scheduling for one review (design §5):
 * correct → streak+1, interval from ladder (streak>6: prev*1.5 capped 365), ease+0.1, passed=true
 * wrong   → streak=0, interval=3 days, ease-0.2, passed=false
 */
export function applySm2(current: MemoryState, correct: boolean, now: Date): Sm2Result {
  if (!correct) {
    return {
      ease: clampEase(current.ease, -0.2),
      intervalDays: WRONG_RETRY_DAYS,
      dueAt: addDays(now, WRONG_RETRY_DAYS).toISOString(),
      streak: 0,
      passed: false,
    };
  }
  const streak = current.streak + 1;
  const intervalDays = nextInterval(streak, current.intervalDays);
  return {
    ease: clampEase(current.ease, 0.1),
    intervalDays,
    dueAt: addDays(now, intervalDays).toISOString(),
    streak,
    passed: true,
  };
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86400000);
}

export function isDue(state: MemoryState, now: Date): boolean {
  return new Date(state.dueAt).getTime() <= now.getTime();
}
