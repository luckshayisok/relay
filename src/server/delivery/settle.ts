import { jitteredWait, judgeStatus, type Verdict } from "@/lib/retry";
import { raiseAlert } from "../alerts";
import { db } from "../db";
import { noteFailure, noteSuccess } from "../incidents";
import type { Job } from "./claim";
import type { SendResult } from "./send";

type Next =
  | { status: "delivered" }
  | { status: "pending"; waitSec: number }
  | { status: "failed"; stopReason: "out_of_tries" | "rejected" | "blocked" };

/** Any number, as long as it isn't used for another kind of lock. */
const SETTLE_LOCK = 7_205_111;

/** Decides what happens to a delivery after a try. */
export function decide(job: Pick<Job, "number" | "destination">, result: SendResult): Next {
  const verdict: Verdict =
    result.outcome === "blocked"
      ? "stop"
      : result.responseStatus === null
        ? "retry"
        : judgeStatus(result.responseStatus);

  if (verdict === "delivered") return { status: "delivered" };
  if (verdict === "stop") {
    return { status: "failed", stopReason: result.outcome === "blocked" ? "blocked" : "rejected" };
  }
  if (job.number >= job.destination.maxAttempts) return { status: "failed", stopReason: "out_of_tries" };
  return {
    status: "pending",
    waitSec: Math.max(jitteredWait(job.number, job.destination), result.retryAfterSec ?? 0),
  };
}

/**
 * Writes down the result of a try and moves the delivery on, all or nothing.
 *
 * Returns false if the delivery was no longer ours. That happens when this worker
 * was so slow that its lease ran out and another one took over.
 */
export async function settle(job: Job, result: SendResult): Promise<boolean> {
  const next = decide(job, result);

  return db.$transaction(async (tx) => {
    // Results for one destination are written one at a time. Spotting an outage
    // means counting failures and touching several deliveries, and two of these
    // running at once could miscount or wait on each other forever.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETTLE_LOCK}::int, hashtext(${job.destination.id}))`;

    // Every claim raises attempt_count, so if it still matches nobody else has
    // claimed this delivery since we did.
    const waitSec = next.status === "pending" ? next.waitSec : null;
    const moved = await tx.$executeRaw`
      UPDATE delivery
      SET status = ${next.status}::delivery_status,
          stop_reason = ${next.status === "failed" ? next.stopReason : null}::stop_reason,
          next_attempt_at = now() + make_interval(secs => ${waitSec}::float8),
          finished_at = CASE WHEN ${waitSec}::float8 IS NULL THEN now() END,
          lease_until = NULL,
          updated_at = now()
      WHERE id = ${job.delivery.id} AND status = 'delivering' AND attempt_count = ${job.number}`;

    // The request did happen, so its result is recorded even if we lost the lease.
    // This comes second because claiming locks the delivery before its tries too. The
    // other way round, a late result and a new claim could wait for each other forever.
    await tx.$executeRaw`
      UPDATE attempt
      SET outcome = ${result.outcome}::outcome,
          request_headers = ${JSON.stringify(result.requestHeaders)}::jsonb,
          response_status = ${result.responseStatus},
          response_body = ${result.responseBody},
          error_code = ${result.errorCode},
          error_message = ${result.errorMessage},
          duration_ms = ${result.durationMs},
          completed_at = now()
      WHERE id = ${job.attemptId}`;
    if (moved === 0) return false;

    if (next.status === "delivered") {
      await noteSuccess(tx, job.destination.id, job.attemptId);
    } else {
      const incidentId = await noteFailure(tx, job.destination.id, job.attemptId);
      if (next.status === "failed") await raiseAlert(tx, job, result, incidentId);
    }
    return true;
  });
}
