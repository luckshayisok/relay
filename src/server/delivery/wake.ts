import { after } from "next/server";
import { deliveryMode } from "../env";
import { drain } from "./worker";

let draining: Promise<unknown> | null = null;

/**
 * Starts delivering at once when there is no worker process to do it.
 *
 * This is only a head start. The function can be cut off at any moment, and then
 * the scheduled call to `/api/worker/run` picks up whatever is left in the queue.
 */
export function wakeWorker(): void {
  if (deliveryMode() === "serverless") deliverAfterResponse();
}

/** Delivers whatever is due once the current response has been sent. */
export function deliverAfterResponse(): void {
  after(() => {
    // One run per instance is enough. It keeps claiming until nothing is due.
    draining ??= drain({ budgetMs: 200_000, lingerMs: 8_000 })
      .catch((error) => console.error("Delivering after a request failed:", error))
      .finally(() => {
        draining = null;
      });
    return draining;
  });
}
