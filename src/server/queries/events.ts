import { Prisma } from "@/generated/prisma/client";
import { RELAY_SOURCE } from "@/lib/subscriptions";
import { type DeliveryState, type EventState, STATE_FILTERS, type StateFilter, stateFromSeverity } from "@/lib/states";
import { db } from "../db";

export type EventFilter = {
  search?: string;
  state?: StateFilter;
  source?: string;
  destinationId?: string;
  incidentId?: string;
  from?: Date;
  to?: Date;
};

export type EventRow = {
  id: string;
  source: string;
  type: string;
  customer: string | null;
  reference: string | null;
  amount: string | null;
  currency: string | null;
  receivedAt: Date;
  state: EventState;
  retries: number;
  deliveries: { id: string; name: string; state: DeliveryState }[];
};

/** Lets `%` and `_` in a search mean themselves. */
const like = (search: string) => `%${search.replace(/[\\%_]/g, "\\$&")}%`;

/** `worst` is the event's state as a severity. See the `current_delivery` view. */
const worst = Prisma.sql`(SELECT min(severity) FROM current_delivery WHERE current_delivery.event_id = event.id)`;

function conditions(filter: EventFilter): Prisma.Sql {
  const all: Prisma.Sql[] = [
    // Relay's own alerts are left out unless someone asks for them.
    filter.source ? Prisma.sql`event.source = ${filter.source}` : Prisma.sql`event.source <> ${RELAY_SOURCE}`,
  ];
  if (filter.search) {
    const pattern = like(filter.search.trim());
    all.push(Prisma.sql`(event.id ILIKE ${pattern} OR event.source_event_id ILIKE ${pattern} OR event.type ILIKE ${pattern}
      OR event.customer ILIKE ${pattern} OR event.reference ILIKE ${pattern})`);
  }
  if (filter.from) all.push(Prisma.sql`event.received_at >= ${filter.from}`);
  if (filter.to) all.push(Prisma.sql`event.received_at <= ${filter.to}`);
  if (filter.destinationId) {
    all.push(Prisma.sql`EXISTS (SELECT 1 FROM delivery WHERE delivery.event_id = event.id AND delivery.destination_id = ${filter.destinationId})`);
  }
  if (filter.incidentId) {
    all.push(Prisma.sql`EXISTS (SELECT 1 FROM delivery WHERE delivery.event_id = event.id AND delivery.incident_id = ${filter.incidentId})`);
  }
  if (filter.state === "unrouted") all.push(Prisma.sql`${worst} IS NULL`);
  else if (filter.state) all.push(Prisma.sql`${worst} = ANY(${[...STATE_FILTERS[filter.state].severities]}::int[])`);
  return Prisma.join(all, " AND ");
}

type RawEventRow = Omit<EventRow, "receivedAt" | "state"> & { received_at: Date; severity: number | null };

export async function listEvents(filter: EventFilter, page: { size: number; offset?: number }): Promise<EventRow[]> {
  const rows = await db.$queryRaw<RawEventRow[]>`
    SELECT event.id, event.source, event.type, event.customer, event.reference, event.amount, event.currency,
           event.received_at, owed.severity, coalesce(owed.retries, 0)::int AS retries, coalesce(owed.deliveries, '[]') AS deliveries
    FROM (
      SELECT * FROM event WHERE ${conditions(filter)}
      ORDER BY received_at DESC, id DESC
      LIMIT ${page.size} OFFSET ${page.offset ?? 0}
    ) event
    LEFT JOIN LATERAL (
      SELECT min(current_delivery.severity) AS severity,
             sum(greatest(current_delivery.attempt_count - 1, 0)) AS retries,
             json_agg(json_build_object('id', current_delivery.id, 'name', destination.name, 'state', current_delivery.state)
                      ORDER BY destination.name) AS deliveries
      FROM current_delivery JOIN destination ON destination.id = current_delivery.destination_id
      WHERE current_delivery.event_id = event.id
    ) owed ON true
    ORDER BY event.received_at DESC, event.id DESC`;
  return rows.map(({ received_at, severity, ...row }) => ({
    ...row,
    receivedAt: received_at,
    state: stateFromSeverity(severity),
  }));
}

export async function countEvents(filter: EventFilter): Promise<{ total: number; failed: number }> {
  const [row] = await db.$queryRaw<{ total: number; failed: number }[]>`
    SELECT count(*)::int AS total,
           coalesce(sum((SELECT count(*) FROM current_delivery
                         WHERE current_delivery.event_id = event.id AND current_delivery.status = 'failed')), 0)::int AS failed
    FROM event WHERE ${conditions(filter)}`;
  return row;
}

/** Deliveries that need a person, for either a list of events or everything a filter matches. */
export async function failedDeliveryIds(which: { eventIds: string[] } | { filter: EventFilter }): Promise<string[]> {
  const condition =
    "eventIds" in which ? Prisma.sql`event.id = ANY(${which.eventIds})` : conditions(which.filter);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT current_delivery.id FROM current_delivery JOIN event ON event.id = current_delivery.event_id
    WHERE current_delivery.status = 'failed' AND ${condition}
    ORDER BY event.received_at, event.id`;
  return rows.map(({ id }) => id);
}

export async function eventIdsMatching(filter: EventFilter, limit: number): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM event WHERE ${conditions(filter)} ORDER BY received_at DESC LIMIT ${limit}`;
  return rows.map(({ id }) => id);
}

export type Progress = {
  /** One per event that was found. */
  states: Record<string, EventState>;
  apps: { name: string; arrived: number; needsYou: number; total: number }[];
};

/** Where a batch of events stands, for watching it live in the sandbox. */
export async function progressOf(eventIds: string[]): Promise<Progress> {
  const [events, apps] = await Promise.all([
    db.$queryRaw<{ id: string; severity: number | null }[]>`
      SELECT id, ${worst} AS severity FROM event WHERE id = ANY(${eventIds})`,
    db.$queryRaw<{ name: string; arrived: number; needs_you: number; total: number }[]>`
      SELECT destination.name, count(*)::int AS total,
             count(*) FILTER (WHERE status = 'delivered')::int AS arrived,
             count(*) FILTER (WHERE status = 'failed')::int AS needs_you
      FROM current_delivery JOIN destination ON destination.id = destination_id
      WHERE event_id = ANY(${eventIds}) GROUP BY destination.name ORDER BY destination.name`,
  ]);
  return {
    states: Object.fromEntries(events.map(({ id, severity }) => [id, stateFromSeverity(severity)])),
    apps: apps.map(({ needs_you, ...app }) => ({ ...app, needsYou: needs_you })),
  };
}

/** Every source that has ever sent something, for the filter. */
export async function listSources(): Promise<string[]> {
  const rows = await db.event.groupBy({ by: ["source"], orderBy: { source: "asc" } });
  return rows.map(({ source }) => source);
}

/** Everything about one event, including deliveries that a replay replaced. */
export async function getEvent(id: string) {
  // One snapshot for both. Otherwise a replay that lands in between leaves a delivery without a state.
  const [event, states] = await db.$transaction([
    db.event.findUnique({
      where: { id },
      include: {
        deliveries: {
          include: { destination: true, replay: true, attempts: { orderBy: { number: "asc" } } },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    db.$queryRaw<{ id: string; state: DeliveryState }[]>`SELECT id, state FROM current_delivery WHERE event_id = ${id}`,
  ], { isolationLevel: "RepeatableRead" });
  if (!event) return null;

  const stateOf = new Map(states.map(({ id, state }) => [id, state]));
  const byDestination = Map.groupBy(event.deliveries, (delivery) => delivery.destinationId);
  const journeys = [...byDestination.values()].map((deliveries) => {
    const current = deliveries.find((delivery) => delivery.supersededAt === null)!;
    return { destination: current.destination, current, state: stateOf.get(current.id)!, deliveries };
  });
  journeys.sort((a, b) => a.destination.name.localeCompare(b.destination.name));
  return { ...event, journeys };
}

export type EventDetail = NonNullable<Awaited<ReturnType<typeof getEvent>>>;
export type Journey = EventDetail["journeys"][number];
