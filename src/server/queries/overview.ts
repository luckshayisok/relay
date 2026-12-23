import { type EventState, stateFromSeverity } from "@/lib/states";
import { RELAY_SOURCE } from "@/lib/subscriptions";
import { db } from "../db";

export const WINDOWS = { "1h": 1, "24h": 24, "7d": 24 * 7 } as const;
export type Window = keyof typeof WINDOWS;

/** One event in the register. Short names because there can be hundreds of them. */
export type RegisterMark = { id: string; state: EventState; at: string; type: string; who: string | null };

const MOST_MARKS = 600;

export async function getRegister(window: Window) {
  const hours = WINDOWS[window];
  const [counts, latest] = await Promise.all([
    db.$queryRaw<{ severity: number | null; count: number }[]>`
      SELECT severity, count(*)::int AS count
      FROM (
        SELECT (SELECT min(severity) FROM current_delivery WHERE event_id = event.id) AS severity
        FROM event
        WHERE received_at > now() - make_interval(hours => ${hours}::int) AND source <> ${RELAY_SOURCE}
      ) events
      GROUP BY severity`,
    db.$queryRaw<
      { id: string; type: string; customer: string | null; reference: string | null; received_at: Date; severity: number | null }[]
    >`
      SELECT id, type, customer, reference, received_at,
             (SELECT min(severity) FROM current_delivery WHERE event_id = event.id) AS severity
      FROM event
      WHERE received_at > now() - make_interval(hours => ${hours}::int) AND source <> ${RELAY_SOURCE}
      ORDER BY received_at DESC, id DESC
      LIMIT ${MOST_MARKS}`,
  ]);

  const byState: Partial<Record<EventState, number>> = {};
  for (const { severity, count } of counts) byState[stateFromSeverity(severity)] = count;

  return {
    total: counts.reduce((sum, { count }) => sum + count, 0),
    byState,
    // Oldest first, so the register reads like text.
    marks: latest.reverse().map(
      (row): RegisterMark => ({
        id: row.id,
        state: stateFromSeverity(row.severity),
        at: row.received_at.toISOString(),
        type: row.type,
        who: row.customer ?? row.reference,
      }),
    ),
  };
}

export type Register = Awaited<ReturnType<typeof getRegister>>;

/**
 * Whether Relay itself has stopped working: something has been due for a minute and
 * no request has gone out in that time. Returns when the oldest one was due.
 *
 * Both halves matter. A slow app with a backlog also has overdue deliveries, but
 * then requests are still going out.
 */
export async function stalledSince(): Promise<Date | null> {
  const [row] = await db.$queryRaw<{ since: Date | null }[]>`
    SELECT min(delivery.next_attempt_at) AS since
    FROM delivery JOIN destination ON destination.id = delivery.destination_id
    WHERE delivery.status IN ('pending', 'delivering') AND destination.paused_at IS NULL
      AND delivery.next_attempt_at < now() - interval '1 minute'
      AND NOT EXISTS (
        SELECT 1 FROM destination busy
        CROSS JOIN LATERAL (
          SELECT started_at FROM attempt WHERE destination_id = busy.id ORDER BY started_at DESC LIMIT 1
        ) latest
        WHERE latest.started_at > now() - interval '1 minute'
      )`;
  return row.since;
}

export async function hasAnyEvents(): Promise<boolean> {
  return (await db.event.findFirst({ select: { id: true } })) !== null;
}
