import { setTimeout as sleep } from "node:timers/promises";
import { db } from "../db";
import { claimDue, type Job } from "./claim";
import { send } from "./send";
import { settle } from "./settle";

/** Requests one process has open at once, across all destinations. */
const CAPACITY = 100;
const POLL_MS = 500;

/**
 * The delivery loop. Both ways of running Relay use it:
 * a long-lived worker process, and short runs inside serverless functions.
 *
 * It keeps nothing important in memory. If the process disappears at any point,
 * the rows in Postgres say what still has to be done.
 */
async function run(options: {
  /** Stop taking on new work. Requests already in the air are still finished. */
  shouldStop: () => boolean;
  /** Nothing is due and nothing is in the air. Return false to end the run. */
  whenIdle: () => Promise<boolean>;
}): Promise<number> {
  const inFlight = new Set<Promise<void>>();
  let taken = 0;

  while (!options.shouldStop()) {
    const jobs = await claimDue(CAPACITY - inFlight.size);
    taken += jobs.length;
    for (const job of jobs) {
      const delivery: Promise<void> = deliver(job).finally(() => inFlight.delete(delivery));
      inFlight.add(delivery);
    }

    // A finished request frees a slot, so look again as soon as one does.
    if (inFlight.size > 0) await Promise.race([...inFlight, sleep(POLL_MS)]);
    else if (!(await options.whenIdle())) break;
  }

  await Promise.all(inFlight);
  return taken;
}

/** Pauses between tries at saving a result. Together well inside the lease. */
const SAVE_RETRY_MS = [250, 1000, 4000];

async function deliver(job: Job): Promise<void> {
  const result = await send(job);
  for (let tries = 0; ; tries++) {
    try {
      await settle(job, result);
      return;
    } catch (error) {
      // The app may already have acted on the event. If we forget that, it gets
      // the event again, so a short database hiccup is worth waiting out.
      const pause = SAVE_RETRY_MS[tries];
      if (pause === undefined) {
        // Still nothing lost: the lease runs out and the delivery is tried again.
        console.error(`Couldn't record try ${job.number} of ${job.delivery.id}:`, error);
        return;
      }
      await sleep(pause);
    }
  }
}

/** Runs until `signal` fires. Used by `npm run worker`. */
export async function runForever(signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      await run({
        shouldStop: () => signal.aborted,
        whenIdle: async () => {
          await sleep(POLL_MS, undefined, { signal }).catch(() => {});
          return !signal.aborted;
        },
      });
    } catch (error) {
      console.error("The worker hit a problem and will carry on in a second:", error);
      await sleep(1000);
    }
  }
}

/**
 * Delivers what is due, waits a little for retries that are about to be, and ends.
 * Used where a process can't stay up. Returns how many tries it made.
 */
export async function drain({ budgetMs, lingerMs = 0 }: { budgetMs: number; lingerMs?: number }): Promise<number> {
  const stopAt = Date.now() + budgetMs;
  let cameUpEmpty = 0;
  return run({
    shouldStop: () => Date.now() >= stopAt,
    whenIdle: async () => {
      const waitMs = await msUntilNextDue();
      if (waitMs === null || waitMs > lingerMs || Date.now() + waitMs >= stopAt) return false;
      // Due, yet we couldn't claim it: another worker is using that app's slots
      // and will take the next one itself.
      if (waitMs === 0 && ++cameUpEmpty > 3) return false;
      await sleep(Math.max(waitMs, 100));
      return true;
    },
  });
}

async function msUntilNextDue(): Promise<number | null> {
  const [row] = await db.$queryRaw<{ ms: number | null }[]>`
    SELECT greatest(0, extract(epoch FROM min(next_attempt_at) - clock_timestamp()) * 1000)::float8 AS ms
    FROM delivery JOIN destination ON destination.id = delivery.destination_id
    WHERE delivery.status = 'pending' AND destination.paused_at IS NULL`;
  return row.ms;
}
