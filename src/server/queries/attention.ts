import { cache } from "react";
import { Prisma } from "@/generated/prisma/client";
import { explain, type Explanation, type Outcome, resultLabel } from "@/lib/explain";
import { earliestGiveUp, guaranteedCoverageSec, presetThatCovers, type PresetName, type RetryPolicy } from "@/lib/retry";
import { type EventState, stateFromSeverity } from "@/lib/states";
import { db } from "../db";
import { ON_AND_OFF, UNFINISHED } from "../incidents";

const MOST_MARKS = 400;

export type OutageReport = {
  id: string;
  destination: { id: string; name: string; paused: boolean; maxInFlight: number } & RetryPolicy;
  startedAt: Date;
  recoveredAt: Date | null;
  /** The app accepted something in between, so it wasn't down the whole time. */
  onAndOff: boolean;
  /** The outage the app is in now, if it came back after this one and then went down again. */
  downAgain: { id: string; startedAt: Date } | null;
  /** What came back, most common first, e.g. "503 Service Unavailable" 118 times. */
  answers: { label: string; count: number }[];
  /** The latest thing that went wrong, in words. `answer` is null if nothing came back at all. */
  lastFailure: ({ answer: string | null; body: string | null; at: Date } & Explanation) | null;
  /** Events caught in it, and where each of them stands now. `rejected` is part of `needsYou`. */
  events: { total: number; arrived: number; waiting: number; needsYou: number; rejected: number; setAside: number };
  /** The same events one by one, oldest first. */
  marks: { id: string; state: EventState }[];
  customers: string[];
  /** While it lasts: when the first event will run out of tries, at the earliest. */
  givesUpAt: Date | null;
  /** The gentlest retry preset that would have outlasted it, if more patience is all it took. */
  suggestedPreset: PresetName | null;
};

/** Outages that are still going on, or whose events haven't all arrived yet. Most urgent first. */
export async function openOutages(): Promise<OutageReport[]> {
  const reports = await outages(Prisma.sql`recovered_at IS NULL OR ${UNFINISHED}`);

  // Outages that need someone come first. Among those, an app that is still down goes
  // before one that is back, because it is still doing damage. Then by how many
  // customers are affected.
  const urgency = ({ recoveredAt, events }: OutageReport) => (events.needsYou > 0 ? 2 : 0) + (recoveredAt === null ? 1 : 0);
  return reports.sort(
    (a, b) =>
      urgency(b) - urgency(a) || b.customers.length - a.customers.length || b.startedAt.getTime() - a.startedAt.getTime(),
  );
}

/**
 * The latest outages that are completely over. One without events has nothing left to
 * tell: they were caught again in a later outage, or deleted after their keeping time.
 */
export const settledOutages = (limit: number) =>
  outages(
    Prisma.sql`recovered_at IS NOT NULL AND NOT ${UNFINISHED}
               AND EXISTS (SELECT FROM current_delivery WHERE incident_id = incident.id)`,
    limit,
  );

/** Newest first. */
async function outages(condition: Prisma.Sql, limit = 50): Promise<OutageReport[]> {
  const found = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM incident WHERE ${condition} ORDER BY started_at DESC LIMIT ${limit}`;
  return Promise.all(found.map(({ id }) => describeOutage(id)));
}

async function describeOutage(id: string): Promise<OutageReport> {
  const [incident, [{ onAndOff }], [downAgain], [counts], marks, customers, answers, [last], waiting] = await Promise.all([
    db.incident.findUniqueOrThrow({ where: { id }, include: { destination: true } }),
    db.$queryRaw<{ onAndOff: boolean }[]>`SELECT ${ON_AND_OFF} AS "onAndOff" FROM incident WHERE id = ${id}`,
    db.$queryRaw<{ id: string; startedAt: Date }[]>`
      SELECT newer.id, newer.started_at AS "startedAt"
      FROM incident newer JOIN incident this USING (destination_id)
      WHERE this.id = ${id} AND newer.id <> ${id} AND newer.recovered_at IS NULL`,
    db.$queryRaw<
      { total: number; arrived: number; waiting: number; needs_you: number; rejected: number; set_aside: number }[]
    >`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'delivered')::int AS arrived,
             count(*) FILTER (WHERE status IN ('pending', 'delivering'))::int AS waiting,
             count(*) FILTER (WHERE status = 'failed')::int AS needs_you,
             count(*) FILTER (WHERE status = 'failed' AND stop_reason <> 'out_of_tries')::int AS rejected,
             count(*) FILTER (WHERE status = 'set_aside')::int AS set_aside
      FROM current_delivery WHERE incident_id = ${id}`,
    db.$queryRaw<{ event_id: string; severity: number }[]>`
      SELECT event_id, severity FROM current_delivery JOIN event ON event.id = event_id
      WHERE incident_id = ${id} ORDER BY event.received_at, event.id LIMIT ${MOST_MARKS}`,
    db.$queryRaw<{ customer: string }[]>`
      SELECT DISTINCT event.customer FROM delivery JOIN event ON event.id = delivery.event_id
      WHERE delivery.incident_id = ${id} AND event.customer IS NOT NULL
      ORDER BY event.customer`,
    db.$queryRaw<{ outcome: Outcome; status: number | null; code: string | null; count: number }[]>`
      SELECT attempt.outcome, attempt.response_status AS status, attempt.error_code AS code, count(*)::int AS count
      FROM attempt JOIN delivery ON delivery.id = attempt.delivery_id
      WHERE delivery.incident_id = ${id} AND attempt.outcome IN ('http_error', 'timeout', 'network_error')
      GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 3`,
    db.attempt.findMany({
      where: { delivery: { incidentId: id }, outcome: { in: ["http_error", "timeout", "network_error"] } },
      orderBy: { startedAt: "desc" },
      take: 1,
    }),
    db.delivery.findMany({
      where: { incidentId: id, status: "pending", supersededAt: null },
      select: { nextAttemptAt: true, attemptCount: true },
    }),
  ]);

  const { destination, startedAt, recoveredAt } = incident;
  const giveUpTimes = waiting.map((delivery) =>
    earliestGiveUp(delivery.nextAttemptAt!, delivery.attemptCount, destination).getTime(),
  );
  const lastedSec = ((recoveredAt ?? new Date()).getTime() - startedAt.getTime()) / 1000;
  // Patience is all it takes if the outage has outlasted the app's schedule. It doesn't
  // help with an event the app turned down.
  const tooShort = guaranteedCoverageSec(destination) < lastedSec;
  const suggestedPreset = tooShort && counts.needs_you > 0 && counts.rejected === 0 ? presetThatCovers(lastedSec) : null;

  return {
    id,
    destination: {
      id: destination.id,
      name: destination.name,
      paused: destination.pausedAt !== null,
      maxInFlight: destination.maxInFlight,
      maxAttempts: destination.maxAttempts,
      baseDelaySec: destination.baseDelaySec,
      maxDelaySec: destination.maxDelaySec,
    },
    startedAt,
    recoveredAt,
    onAndOff,
    downAgain: downAgain ?? null,
    answers: answers.map(({ outcome, status, code, count }) => ({
      label: resultLabel({ outcome, responseStatus: status, errorCode: code, durationMs: null }),
      count,
    })),
    lastFailure: last
      ? { answer: last.responseStatus ? resultLabel(last) : null, body: last.responseBody, at: last.startedAt, ...explain(last, destination.name) }
      : null,
    events: {
      total: counts.total,
      arrived: counts.arrived,
      waiting: counts.waiting,
      needsYou: counts.needs_you,
      rejected: counts.rejected,
      setAside: counts.set_aside,
    },
    marks: marks.map(({ event_id, severity }) => ({ id: event_id, state: stateFromSeverity(severity) })),
    customers: customers.map(({ customer }) => customer),
    givesUpAt: recoveredAt === null && giveUpTimes.length > 0 ? new Date(Math.min(...giveUpTimes)) : null,
    suggestedPreset,
  };
}

/** Deliveries that failed on their own, not as part of an outage. Oldest first. */
export async function singleFailures() {
  return db.delivery.findMany({
    where: { status: "failed", supersededAt: null, incidentId: null },
    include: {
      event: { select: { id: true, source: true, type: true, customer: true, reference: true, amount: true, currency: true, receivedAt: true } },
      destination: { select: { id: true, name: true } },
      attempts: { orderBy: { number: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
}

export type SingleFailure = Awaited<ReturnType<typeof singleFailures>>[number];

/**
 * How many events need someone, and whether anything is moving. An event that failed at
 * two apps is still one event. Asked once per page view, so the headline and the
 * navigation can't show different numbers.
 */
export const pulse = cache(async (): Promise<{ needsYou: number; moving: boolean }> => {
  const [row] = await db.$queryRaw<{ needs_you: number; moving: boolean }[]>`
    SELECT (SELECT count(DISTINCT event_id) FROM delivery WHERE status = 'failed' AND superseded_at IS NULL)::int AS needs_you,
           EXISTS (SELECT 1 FROM delivery JOIN destination ON destination.id = delivery.destination_id
                   WHERE delivery.status IN ('pending', 'delivering') AND destination.paused_at IS NULL
                     AND delivery.next_attempt_at < now() + interval '2 minutes') AS moving`;
  return { needsYou: row.needs_you, moving: row.moving };
});
