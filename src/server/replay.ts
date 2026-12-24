import { newId } from "@/lib/ids";
import type { ReplayScope } from "@/generated/prisma/enums";
import { db, type Db } from "./db";

/** Counted in events, because that is what people see. One event can go to several apps. */
export type ReplayResult = {
  /** Will go out again. */
  started: number;
  /** Left alone, because they were already on their way or had already arrived. */
  skipped: number;
};

/** A replay of something lost in an outage still counts towards that outage. */
type Owed = { event_id: string; destination_id: string; incident_id: string | null };

/**
 * Sends finished deliveries again.
 *
 * Each one is replaced by a new delivery. The old one keeps its attempts and is
 * marked superseded. If someone else replays the same ones at the same moment,
 * the row locks make one of us wait and then find nothing left to do.
 */
export async function replay(
  deliveryIds: string[],
  scope: Exclude<ReplayScope, "destination">,
  requestedBy: string,
): Promise<ReplayResult> {
  return db.$transaction(async (tx) => {
    const owed = await retire(tx, deliveryIds, ["delivered", "failed", "set_aside"]);
    await startDeliveries(tx, owed, scope, requestedBy);
    const [{ asked }] = await tx.$queryRaw<{ asked: number }[]>`
      SELECT count(DISTINCT event_id)::int AS asked FROM delivery WHERE id = ANY(${deliveryIds})`;
    const started = new Set(owed.map(({ event_id }) => event_id)).size;
    return { started, skipped: asked - started };
  });
}

/**
 * Sends past events to one destination, for example an app added last week that
 * needs last month's orders. Never repeats an event that already arrived there.
 */
export async function sendToDestination(
  eventIds: string[],
  destinationId: string,
  requestedBy: string,
): Promise<ReplayResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.delivery.findMany({
      where: { eventId: { in: eventIds }, destinationId, supersededAt: null },
      select: { id: true, eventId: true },
    });
    const known = new Set(existing.map(({ eventId }) => eventId));
    const neverSent = eventIds
      .filter((eventId) => !known.has(eventId))
      .map((event_id) => ({ event_id, destination_id: destinationId, incident_id: null }));
    const gaveUp = await retire(tx, existing.map(({ id }) => id), ["failed", "set_aside"]);

    const owed = [...neverSent, ...gaveUp];
    await startDeliveries(tx, owed, "destination", requestedBy);
    return { started: owed.length, skipped: eventIds.length - owed.length };
  });
}

async function retire(tx: Db, ids: string[], statuses: string[]): Promise<Owed[]> {
  // Locking in id order means two overlapping replays can't deadlock.
  return tx.$queryRaw<Owed[]>`
    WITH finished AS (
      SELECT id FROM delivery
      WHERE id = ANY(${ids}) AND superseded_at IS NULL AND status::text = ANY(${statuses})
      ORDER BY id
      FOR UPDATE
    )
    UPDATE delivery SET superseded_at = now(), updated_at = now()
    FROM finished WHERE delivery.id = finished.id
    RETURNING delivery.event_id, delivery.destination_id, delivery.incident_id`;
}

async function startDeliveries(tx: Db, owed: Owed[], scope: ReplayScope, requestedBy: string): Promise<void> {
  if (owed.length === 0) return;
  const { id: replayId } = await tx.replay.create({ data: { id: newId("rpl"), scope, requestedBy } });

  // A millisecond apart, in the order the events first arrived, so an app gets
  // "order created" before "order cancelled" as far as we can help it.
  await tx.$executeRaw`
    INSERT INTO delivery (id, event_id, destination_id, incident_id, replay_id, next_attempt_at, updated_at)
    SELECT owed.id, owed.event_id, owed.destination_id, owed.incident_id, ${replayId},
           now() + row_number() OVER (ORDER BY event.received_at, event.id) * interval '1 millisecond', now()
    FROM unnest(${owed.map(() => newId("dlv"))}::text[],
                ${owed.map((row) => row.event_id)}::text[],
                ${owed.map((row) => row.destination_id)}::text[],
                ${owed.map((row) => row.incident_id)}::text[]) AS owed(id, event_id, destination_id, incident_id)
    JOIN event ON event.id = owed.event_id`;
}

/** Skips the wait before the next try. The delivery and its history stay the same. */
export async function tryNow(deliveryIds: string[]): Promise<number> {
  return db.$executeRaw`
    UPDATE delivery SET next_attempt_at = now(), updated_at = now()
    WHERE id = ANY(${deliveryIds}) AND status = 'pending'`;
}

/** Takes failed deliveries off the list without sending them. They can still be replayed. */
export async function setAside(deliveryIds: string[]): Promise<number> {
  return db.$executeRaw`
    UPDATE delivery SET status = 'set_aside', updated_at = now()
    WHERE id = ANY(${deliveryIds}) AND status = 'failed' AND superseded_at IS NULL`;
}
