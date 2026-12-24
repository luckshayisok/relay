import { newId } from "@/lib/ids";
import { db } from "../db";
import { appUrl } from "../env";

/** Any number, as long as every worker uses the same one. */
export const CLAIM_LOCK = 7_205_110;

/**
 * How much longer than its own time limit a delivery stays reserved. After that
 * we assume the worker died. Tests shorten it.
 */
const leaseGraceMs = () => Number(process.env.LEASE_GRACE_MS ?? 15_000);

export type Job = Awaited<ReturnType<typeof claimDue>>[number];

/**
 * Reserves deliveries that are due and records that a try is starting.
 *
 * Each destination has its own number of slots. A slow app fills its own and then
 * gets nothing more, while the others carry on. That is the whole isolation
 * mechanism, and it holds across any number of workers because the slots are
 * counted in the database.
 */
export async function claimDue(limit: number) {
  if (limit <= 0) return [];

  return db.$transaction(async (tx) => {
    // Workers take turns here. Without this, two could count the same free slot.
    // It is held for a few milliseconds and released when the transaction ends.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`;

    const claimed = await tx.$queryRaw<{ id: string }[]>`
      WITH room AS (
        SELECT destination.id, destination.timeout_ms, destination.max_in_flight - count(busy.id) AS free
        FROM destination
        LEFT JOIN delivery busy
          ON busy.destination_id = destination.id AND busy.status = 'delivering' AND busy.lease_until > now()
        WHERE destination.paused_at IS NULL
        GROUP BY destination.id
      ),
      due AS (
        SELECT next.id, room.timeout_ms
        FROM room
        CROSS JOIN LATERAL (
          SELECT id, next_attempt_at
          FROM delivery
          WHERE destination_id = room.id
            AND ((status = 'pending' AND next_attempt_at <= now())
              OR (status = 'delivering' AND lease_until <= now()))
          ORDER BY next_attempt_at
          LIMIT greatest(room.free, 0)
        ) next
        ORDER BY next.next_attempt_at
        LIMIT ${limit}
      )
      UPDATE delivery
      SET status = 'delivering',
          attempt_count = attempt_count + 1,
          lease_until = now() + make_interval(secs => (due.timeout_ms + ${leaseGraceMs()}::int) / 1000.0),
          updated_at = now()
      FROM due
      WHERE delivery.id = due.id AND delivery.status IN ('pending', 'delivering')
      RETURNING delivery.id`;
    if (claimed.length === 0) return [];

    const deliveries = await tx.delivery.findMany({
      where: { id: { in: claimed.map(({ id }) => id) } },
      include: { event: true },
      orderBy: { nextAttemptAt: "asc" },
    });
    // Not part of the query above: Prisma would load both at once, and a transaction has only one connection.
    const destinations = await tx.destination.findMany({ where: { id: { in: deliveries.map((delivery) => delivery.destinationId) } } });
    const jobs = deliveries.map(({ event, ...delivery }) => {
      const destination = destinations.find(({ id }) => id === delivery.destinationId)!;
      return {
        delivery,
        event,
        destination,
        attemptId: newId("att"),
        /** Which try this is. Also proves, later, that the delivery is still ours. */
        number: delivery.attemptCount,
        url: destination.url ?? `${appUrl()}/simulated/${destination.id}`,
      };
    });

    // Only a worker that died leaves a try without an ending.
    await tx.$executeRaw`
      UPDATE attempt SET outcome = 'abandoned', completed_at = now()
      WHERE completed_at IS NULL AND delivery_id = ANY(${jobs.map((job) => job.delivery.id)})`;
    await tx.attempt.createMany({
      data: jobs.map((job) => ({
        id: job.attemptId,
        deliveryId: job.delivery.id,
        destinationId: job.destination.id,
        number: job.number,
        url: job.url,
      })),
    });
    return jobs;
  });
}
