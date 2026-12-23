/**
 * When to try again, and when to stop.
 *
 * Everything here is pure so the schedule the UI shows and the schedule the
 * worker follows come from the same functions.
 */

export type RetryPolicy = {
  /** Total tries, including the first one. */
  maxAttempts: number;
  /** Wait after the first failed try. It doubles after each one. */
  baseDelaySec: number;
  /** No single wait is longer than this. */
  maxDelaySec: number;
};

/**
 * Sized by how long an app can be down before anyone has to do anything:
 * quick lasts at least 30 seconds, standard at least 4 hours, patient at least 2 days.
 */
export const RETRY_PRESETS = {
  quick: { maxAttempts: 5, baseDelaySec: 5, maxDelaySec: 30 },
  standard: { maxAttempts: 16, baseDelaySec: 15, maxDelaySec: 3600 },
  patient: { maxAttempts: 27, baseDelaySec: 15, maxDelaySec: 6 * 3600 },
} as const satisfies Record<string, RetryPolicy>;

export type PresetName = keyof typeof RETRY_PRESETS;

export function presetOf(policy: RetryPolicy): PresetName | null {
  for (const [name, preset] of Object.entries(RETRY_PRESETS)) {
    if (
      preset.maxAttempts === policy.maxAttempts &&
      preset.baseDelaySec === policy.baseDelaySec &&
      preset.maxDelaySec === policy.maxDelaySec
    ) {
      return name as PresetName;
    }
  }
  return null;
}

/** The longest wait after failed try number `attempt` (1-based), before jitter. */
export function waitAfter(attempt: number, policy: RetryPolicy): number {
  return Math.min(policy.maxDelaySec, policy.baseDelaySec * 2 ** (attempt - 1));
}

/**
 * The wait we actually use: somewhere between half and all of `waitAfter`.
 *
 * Half is kept fixed so a wait is never close to zero. The other half is random
 * so events that failed together don't all come back in the same second and
 * knock over an app that has only just restarted.
 */
export function jitteredWait(
  attempt: number,
  policy: RetryPolicy,
  random: () => number = Math.random,
): number {
  const longest = waitAfter(attempt, policy);
  return longest / 2 + (longest / 2) * random();
}

/** Every wait in the policy, in order. One shorter than the number of tries. */
export function schedule(policy: RetryPolicy): number[] {
  return Array.from({ length: policy.maxAttempts - 1 }, (_, i) => waitAfter(i + 1, policy));
}

/**
 * How long an app can be down before Relay gives up on an event, at least.
 * Uses the shortest possible waits so the number we show is a promise, not a hope.
 */
export function guaranteedCoverageSec(policy: RetryPolicy): number {
  return shortestTotal(schedule(policy));
}

/** The soonest a waiting delivery can run out of tries, if they all keep failing. */
export function earliestGiveUp(nextAttemptAt: Date, attemptsMade: number, policy: RetryPolicy): Date {
  const waitsAfterTheNextTry = schedule(policy).slice(attemptsMade);
  return new Date(nextAttemptAt.getTime() + shortestTotal(waitsAfterTheNextTry) * 1000);
}

const shortestTotal = (waits: number[]) => waits.reduce((total, wait) => total + wait / 2, 0);

/** The gentlest preset that would have outlasted an outage of this length. */
export function presetThatCovers(outageSec: number): PresetName | null {
  for (const name of ["quick", "standard", "patient"] as const) {
    if (guaranteedCoverageSec(RETRY_PRESETS[name]) >= outageSec) return name;
  }
  return null;
}

export type Verdict = "delivered" | "retry" | "stop";

/**
 * Codes where the app understood the event and turned it down. The same bytes
 * will get the same answer, so retrying only delays telling someone.
 *
 * 401, 403 and 404 are deliberately not here. During a bad deploy or while a
 * platform restarts an app they are common and go away by themselves.
 */
const REJECTED_THIS_EVENT = new Set([400, 405, 410, 413, 415, 422]);

export function judgeStatus(status: number): Verdict {
  if (status >= 200 && status < 300) return "delivered";
  if (status >= 300 && status < 400) return "stop";
  if (REJECTED_THIS_EVENT.has(status)) return "stop";
  return "retry";
}

const LONGEST_RETRY_AFTER_SEC = 3600;

/** Reads a Retry-After header (seconds or a date). Bounded so an app can't park an event for a year. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value.trim())
    ? Number(value)
    : (Date.parse(value) - now) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(seconds, LONGEST_RETRY_AFTER_SEC);
}
