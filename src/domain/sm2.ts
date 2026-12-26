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

/**
 * Apply SM-2 scheduling for one review.
 * - correct: streak+1; base interval from ladder ([1,3,7,14,30,90] for streak 1..6, then prev*1.5 capped 365);
 *   interval = round(base * ease / 2.5); ease = min(3.0, ease+0.1); passed = true
 * - wrong: streak=0, interval=3 days, ease = max(1.3, ease-0.2), passed = false (revoked if forgotten)
 */
export function applySm2(current: MemoryState, correct: boolean, now: Date): Sm2Result {
  if (correct) {
    const streak = current.streak + 1;
    const easeBase = Math.min(MAX_EASE, current.ease + 0.1);
    const ease = easeBase;
    let intervalDays: number;
    if (streak <= STREAK_LADDER.length) {
      intervalDays = STREAK_LADDER[streak - 1]!;
    } else {
      intervalDays = Math.max(1, Math.round(current.intervalDays * 1.5));
    }
    intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
    return {
      ease,
      intervalDays,
      dueAt: addDays(now, intervalDays).toISOString(),
      streak,
      passed: true,
    };
  }
  const ease = Math.max(MIN_EASE, current.ease - 0.2);
  return {
    ease,
    intervalDays: WRONG_RETRY_DAYS,
    dueAt: addDays(now, WRONG_RETRY_DAYS).toISOString(),
    streak: 0,
    passed: false,
  };
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86400000);
}

export function isDue(state: MemoryState, now: Date): boolean {
  return new Date(state.dueAt).getTime() <= now.getTime();
}
