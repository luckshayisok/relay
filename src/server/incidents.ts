import { newId } from "@/lib/ids";
import type { Db } from "./db";

/**
 * Tells "one odd event" apart from "the app is down".
 *
 * The rule: three different events fail at the same destination within five
 * minutes. From then on they are one problem with one cause, and the screens can
 * say "Store API is down, 42 events are waiting" instead of listing 42 errors.
 *
 * The outage ends the first time the app accepts something again. If it starts
 * failing again within ten minutes, it is the same outage.
 */
export const OUTAGE_MIN_EVENTS = 3;
const WINDOW = "5 minutes";
const SAME_OUTAGE_WITHIN = "10 minutes";

/**
 * Call after a failed try has been written. Returns the outage it belongs to.
 * The caller holds the destination's settle lock, so nothing here can race.
 */
export async function noteFailure(tx: Db, destinationId: string, attemptId: string): Promise<string | null> {
  const [last] = await tx.$queryRaw<{ id: string; ongoing: boolean; recovered_at: Date | null; recent: boolean }[]>`
    SELECT incident.id, incident.recovered_at,
           -- A slow failure can land after the app is back. It still belongs to the outage it started in.
           (incident.recovered_at IS NULL OR attempt.started_at < incident.recovered_at) AS ongoing,
           incident.recovered_at > now() - ${SAME_OUTAGE_WITHIN}::interval AS recent
    FROM incident, attempt
    WHERE incident.destination_id = ${destinationId} AND attempt.id = ${attemptId}
    ORDER BY incident.started_at DESC
    LIMIT 1`;

  if (last?.ongoing) {
    await tx.$executeRaw`
      UPDATE incident SET last_failure_at = now() WHERE id = ${last.id}`;
    await tx.$executeRaw`
      UPDATE delivery SET incident_id = ${last.id}
      FROM attempt WHERE attempt.id = ${attemptId} AND delivery.id = attempt.delivery_id`;
    return last.id;
  }

  // Tries cut short by a Relay restart say nothing about the app, so they don't count.
  const failing = await tx.$queryRaw<{ delivery_id: string; event_id: string; started_at: Date }[]>`
    SELECT attempt.delivery_id, delivery.event_id, min(attempt.started_at) AS started_at
    FROM attempt JOIN delivery ON delivery.id = attempt.delivery_id
    WHERE attempt.destination_id = ${destinationId}
      AND attempt.outcome IN ('http_error', 'timeout', 'network_error')
      AND attempt.started_at > now() - ${WINDOW}::interval
      AND attempt.started_at > coalesce(${last?.recovered_at ?? null}::timestamptz, '-infinity')
    GROUP BY attempt.delivery_id, delivery.event_id`;
  if (new Set(failing.map((row) => row.event_id)).size < OUTAGE_MIN_EVENTS) return null;

  const id = last?.recent ? last.id : newId("inc");
  const startedAt = new Date(Math.min(...failing.map((row) => row.started_at.getTime())));
  await tx.$executeRaw`
    INSERT INTO incident (id, destination_id, started_at, last_failure_at)
    VALUES (${id}, ${destinationId}, ${startedAt}, now())
    ON CONFLICT (id) DO UPDATE SET recovered_at = NULL, last_failure_at = now()`;
  await tx.$executeRaw`
    UPDATE delivery SET incident_id = ${id} WHERE id = ANY(${failing.map((row) => row.delivery_id)})`;
  return id;
}

/** Call after the app has accepted something. Ends the outage, if there is one. */
export async function noteSuccess(tx: Db, destinationId: string, attemptId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE incident SET recovered_at = now()
    FROM attempt
    WHERE incident.destination_id = ${destinationId} AND incident.recovered_at IS NULL
      AND attempt.id = ${attemptId} AND attempt.started_at > incident.started_at`;
}
