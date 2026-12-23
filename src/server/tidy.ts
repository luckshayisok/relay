import { db } from "./db";
import { resetDemo } from "./demo";
import { env } from "./env";

const DEMO_STALE_AFTER_HOURS = 20;

/**
 * Daily housekeeping. Deletes events past their keeping time, but only those that
 * are finished: an event that still needs someone is never deleted.
 */
export async function tidy(): Promise<{ deleted: number; demoReset: boolean }> {
  const { DEMO_MODE, RETENTION_DAYS } = env();

  const deleted = await db.$executeRaw`
    DELETE FROM event
    WHERE received_at < now() - make_interval(days => ${RETENTION_DAYS}::int)
      AND NOT EXISTS (SELECT 1 FROM current_delivery
                      WHERE event_id = event.id AND status NOT IN ('delivered', 'set_aside'))`;

  // "Last night's outage" stops making sense after a few days. If nobody has used
  // the demo since yesterday, start it over so the next visitor finds it fresh.
  let demoReset = false;
  if (DEMO_MODE) {
    const latest = await db.event.findFirst({ orderBy: { receivedAt: "desc" }, select: { receivedAt: true } });
    demoReset = !latest || Date.now() - latest.receivedAt.getTime() > DEMO_STALE_AFTER_HOURS * 3600_000;
    if (demoReset) await resetDemo();
  }
  return { deleted, demoReset };
}
