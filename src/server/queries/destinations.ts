import { db } from "../db";
import { ON_AND_OFF } from "../incidents";

export type Health = "paused" | "failing" | "on_and_off" | "unsteady" | "accepting" | "unused";

export type DestinationSummary = {
  id: string;
  name: string;
  kind: "http" | "simulated";
  health: Health;
  /** When it started failing, or when it was paused. */
  since: Date | null;
  /** Of the tries in the last 24 hours. Null if there were none. */
  successRate: number | null;
  tries: number;
  medianMs: number | null;
  lastTryAt: Date | null;
  waiting: number;
  needsYou: number;
  /** The last 24 hours of tries, oldest first, one entry per half hour. */
  history: HalfHour[];
};

export type HalfHour = { from: Date; delivered: number; failed: number };

const HALF_HOUR_MS = 1800 * 1000;
const HISTORY_LENGTH = 48;

/** Tries that say something about the app. One cut short by a Relay restart doesn't. */
const ANSWERED = ["delivered", "http_error", "timeout", "network_error"];

export async function listDestinations(): Promise<DestinationSummary[]> {
  const [rows, buckets] = await Promise.all([
    db.$queryRaw<
      {
        id: string;
        name: string;
        kind: "http" | "simulated";
        paused_at: Date | null;
        failing_since: Date | null;
        on_and_off: boolean;
        tries: number;
        delivered: number;
        median_ms: number | null;
        last_try_at: Date | null;
        last_failed: boolean | null;
        waiting: number;
        needs_you: number;
      }[]
    >`
      SELECT destination.id, destination.name, destination.kind, destination.paused_at,
             incident.started_at AS failing_since, ${ON_AND_OFF} AS on_and_off,
             recent.tries, recent.delivered, recent.median_ms, latest.started_at AS last_try_at,
             latest.outcome <> 'delivered' AS last_failed, owed.waiting, owed.needs_you
      FROM destination
      LEFT JOIN incident ON incident.destination_id = destination.id AND incident.recovered_at IS NULL
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS tries,
               count(*) FILTER (WHERE outcome = 'delivered')::int AS delivered,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE outcome = 'delivered')::int AS median_ms
        FROM attempt
        WHERE destination_id = destination.id AND started_at > now() - interval '24 hours' AND outcome::text = ANY(${ANSWERED})
      ) recent
      LEFT JOIN LATERAL (
        SELECT outcome, started_at FROM attempt
        WHERE destination_id = destination.id AND outcome::text = ANY(${ANSWERED})
        ORDER BY started_at DESC LIMIT 1
      ) latest ON true
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE status IN ('pending', 'delivering'))::int AS waiting,
               count(*) FILTER (WHERE status = 'failed')::int AS needs_you
        FROM current_delivery WHERE destination_id = destination.id
      ) owed
      ORDER BY destination.created_at, destination.id`,
    db.$queryRaw<{ destination_id: string; bucket: number; delivered: number; failed: number }[]>`
      SELECT destination_id,
             ${HISTORY_LENGTH} - 1 - floor(extract(epoch FROM now() - started_at) / 1800)::int AS bucket,
             count(*) FILTER (WHERE outcome = 'delivered')::int AS delivered,
             count(*) FILTER (WHERE outcome <> 'delivered')::int AS failed
      FROM attempt
      WHERE started_at > now() - interval '24 hours' AND outcome::text = ANY(${ANSWERED})
      GROUP BY 1, 2`,
  ]);

  const now = Date.now();
  return rows.map((row) => {
    const history = Array.from({ length: HISTORY_LENGTH }, (_, i) => ({
      from: new Date(now - (HISTORY_LENGTH - i) * HALF_HOUR_MS),
      delivered: 0,
      failed: 0,
    }));
    for (const { destination_id, bucket, delivered, failed } of buckets) {
      if (destination_id === row.id && history[bucket]) Object.assign(history[bucket], { delivered, failed });
    }
    const health: Health = row.paused_at
      ? "paused"
      : row.failing_since
        ? (row.on_and_off ? "on_and_off" : "failing")
        : row.last_failed === null
          ? "unused"
          : row.last_failed
            ? "unsteady"
            : "accepting";
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      health,
      since: row.paused_at ?? row.failing_since,
      successRate: row.tries ? row.delivered / row.tries : null,
      tries: row.tries,
      medianMs: row.median_ms,
      lastTryAt: row.last_try_at,
      waiting: row.waiting,
      needsYou: row.needs_you,
      history,
    };
  });
}
