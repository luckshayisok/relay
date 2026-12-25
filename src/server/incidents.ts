import { Prisma } from "@/generated/prisma/client";
import { newId } from "@/lib/ids";
import type { Db } from "./db";

/**
 * Tells "one odd event" apart from "the app is down".
 *
 * The rule: three different events fail at the same destination within five
 * minutes. From then on they are one problem with one cause, and the screens can
 * say "Store API is down, 42 events are waiting" instead of listing 42 errors.
 *
 * The outage ends the first time the app accepts something again. An app that goes up
 * and down is still one problem, so if it starts failing again within ten minutes,
 * while events from the outage are waiting or need someone, it is the same outage.
 * Once they are all dealt with, the outage stays over. The next failure is news then,
 * and gets an outage and an alert of its own.
 */
export const OUTAGE_MIN_EVENTS = 3;
const WINDOW = "5 minutes";
const SAME_OUTAGE_WITHIN = "10 minutes";
const FOLLOW_PER_SUCCESS = 2;

/** SQL: some events of `incident` are still on their way or need someone. */
export const UNFINISHED = Prisma.sql`EXISTS (
  SELECT FROM current_delivery
  WHERE incident_id = incident.id AND status IN ('failed', 'pending', 'delivering'))`;

/**
 * SQL: the app wasn't down for all of `incident`. Between the first failure and the
 * last, it accepted something. What was already on its way when the first failure
 * came back doesn't count.
 */
export const ON_AND_OFF = Prisma.sql`EXISTS (
  WITH tries AS (
    SELECT outcome = 'delivered' AS accepted, started_at, completed_at FROM attempt
    WHERE destination_id = incident.destination_id
      AND outcome IN ('delivered', 'http_error', 'timeout', 'network_error')
      AND started_at BETWEEN incident.started_at AND coalesce(incident.recovered_at, now())
  )
  SELECT FROM tries
  WHERE accepted
    AND started_at > (SELECT min(completed_at) FROM tries WHERE NOT accepted)
    AND completed_at < (SELECT max(started_at) FROM tries WHERE NOT accepted))`;

/**
 * Call after a failed try has been written. Returns the outage it belongs to.
 * The caller holds the destination's settle lock, so nothing here can race.
 */
export async function noteFailure(tx: Db, destinationId: string, attemptId: string): Promise<string | null> {
  const [last] = await tx.$queryRaw<{ id: string; ongoing: boolean; recovered_at: Date | null }[]>`
    SELECT incident.id, incident.recovered_at,
           -- A slow failure can land after the app is back. It still belongs to the outage it started in.
           (incident.recovered_at IS NULL OR attempt.started_at < incident.recovered_at) AS ongoing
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

  const [reopened] = await tx.$queryRaw<{ id: string }[]>`
    UPDATE incident SET recovered_at = NULL, last_failure_at = now()
    WHERE id = ${last?.id ?? null} AND recovered_at > now() - ${SAME_OUTAGE_WITHIN}::interval AND ${UNFINISHED}
    RETURNING id`;
  const id = reopened?.id ?? newId("inc");
  if (!reopened) {
    const startedAt = new Date(Math.min(...failing.map((row) => row.started_at.getTime())));
    await tx.$executeRaw`
      INSERT INTO incident (id, destination_id, started_at, last_failure_at)
      VALUES (${id}, ${destinationId}, ${startedAt}, now())`;
  }
  await tx.$executeRaw`
    UPDATE delivery SET incident_id = ${id} WHERE id = ANY(${failing.map((row) => row.delivery_id)})`;
  return id;
}

/** Call after the app has accepted something. Ends the outage, if there is one, and gets the backlog moving. */
export async function noteSuccess(tx: Db, destinationId: string, attemptId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE incident SET recovered_at = now()
    FROM attempt
    WHERE incident.destination_id = ${destinationId} AND incident.recovered_at IS NULL
      AND attempt.id = ${attemptId} AND attempt.started_at > incident.started_at`;
  await letWaitingFollow(tx, destinationId);
}

/**
 * After hours of failing, the next try can be hours away. Once the app is back there
 * is no reason to wait that long, so every success lets two more go right away.
 *
 * Two, because that empties a backlog in a few rounds but stops by itself if the app
 * falls over again: no success, nothing follows. Each delivery goes early at most
 * once per recovery, so an app that keeps going up and down can't use up the tries.
 * An app that answered 429 asked for the wait, so there it stays.
 */
async function letWaitingFollow(tx: Db, destinationId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE delivery SET next_attempt_at = now(), updated_at = now()
    WHERE id IN (
      SELECT waiting.id
      FROM delivery waiting
      JOIN incident ON incident.id = waiting.incident_id
      JOIN attempt last ON last.delivery_id = waiting.id AND last.number = waiting.attempt_count
      WHERE waiting.destination_id = ${destinationId} AND waiting.status = 'pending' AND waiting.next_attempt_at > now()
        AND last.started_at < incident.recovered_at
        AND last.response_status IS DISTINCT FROM 429
      ORDER BY waiting.next_attempt_at
      LIMIT ${FOLLOW_PER_SUCCESS}
      FOR UPDATE OF waiting SKIP LOCKED
    )`;
}
