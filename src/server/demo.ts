import type { Prisma } from "@/generated/prisma/client";
import { newId } from "@/lib/ids";
import { jitteredWait, RETRY_PRESETS, type RetryPolicy } from "@/lib/retry";
import { makePurchase, makeSample, type Random, type Sample, SAMPLE_TYPES } from "@/lib/samples";
import { RELAY_SOURCE, wants } from "@/lib/subscriptions";
import { ALERT_TYPE } from "./alerts";
import { db } from "./db";
import { CLAIM_LOCK } from "./delivery/claim";
import { describeEvent } from "./describe";
import { appUrl, env } from "./env";

/**
 * Riya's bad night, as data to explore.
 *
 * Eight hours ago Store API went down for 21 minutes while customers were paying.
 * It gave up on each event after about a minute, so those events are waiting for
 * someone. Seven hours before that, Warehouse had a shorter outage that Relay got
 * through without help. Nothing here is typed in by hand: each delivery is played
 * through the same retry rules the worker uses.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type App = {
  name: string;
  subscriptions: string[];
  policy: RetryPolicy;
  /** Down between these two times. */
  outage?: { from: number; to: number };
};

/** The same numbers every time, so the demo always tells the same story. */
function seededRandom(seed: number): Random {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Replaces everything in the database with the demo, so it refuses anywhere but in one. */
export async function resetDemo(now = Date.now()): Promise<void> {
  if (!env().DEMO_MODE) throw new Error("This would replace every event in the database. Set DEMO_MODE=true if that is what you want.");
  const random = seededRandom(7);
  const bigOutage = { from: now - 8 * HOUR, to: now - 8 * HOUR + 21 * MINUTE };
  const smallOutage = { from: now - 15 * HOUR, to: now - 15 * HOUR + 6 * MINUTE };
  const apps: App[] = [
    { name: "Store API", subscriptions: ["stripe:*", "shopify:orders/*"], policy: RETRY_PRESETS.quick, outage: bigOutage },
    {
      name: "Warehouse",
      subscriptions: ["stripe:*", "shopify:*"],
      policy: RETRY_PRESETS.standard,
      outage: smallOutage,
    },
    { name: "Deploy log", subscriptions: ["github:*"], policy: RETRY_PRESETS.standard },
    { name: "On-call channel", subscriptions: [`${RELAY_SOURCE}:*`], policy: RETRY_PRESETS.patient },
  ];

  const destinations = apps.map((app, i) => ({
    id: newId("dst", now - 40 * 24 * HOUR + i),
    name: app.name,
    kind: "simulated" as const,
    subscriptions: app.subscriptions,
    ...app.policy,
    createdAt: new Date(now - 40 * 24 * HOUR + i),
  }));
  const rows = {
    events: [] as Prisma.EventCreateManyInput[],
    incidents: new Map<string, Prisma.IncidentCreateManyInput>(),
    deliveries: [] as Prisma.DeliveryCreateManyInput[],
    attempts: [] as Prisma.AttemptCreateManyInput[],
    receipts: [] as Prisma.SimulatedReceiptCreateManyInput[],
  };

  /** Plays one delivery forward from the moment its event arrived. */
  function deliver(event: Prisma.EventCreateManyInput, app: App, arrivedAt: number, rejected: boolean) {
    const destination = destinations[apps.indexOf(app)];
    const deliveryId = newId("dlv", arrivedAt);
    let incidentId: string | null = null;
    let at = arrivedAt + 30 + random() * 200;

    for (let number = 1; ; number++) {
      const down = app.outage && at >= app.outage.from && at < app.outage.to;
      // For the first few minutes the proxy is up and the app behind it isn't.
      const status = down ? (at < app.outage!.from + 4 * MINUTE ? 502 : 503) : rejected ? 422 : 200;
      const durationMs = Math.round(down ? 8 + random() * 40 : 45 + random() * random() * 700);
      const completedAt = at + durationMs;
      rows.attempts.push({
        id: newId("att", at),
        deliveryId,
        destinationId: destination.id,
        number,
        url: `${appUrl()}/simulated/${destination.id}`,
        requestHeaders: requestHeaders(event, deliveryId, number),
        outcome: status === 200 ? "delivered" : "http_error",
        responseStatus: status,
        responseBody: ANSWERS[status],
        durationMs,
        startedAt: new Date(at),
        completedAt: new Date(completedAt),
      });
      if (!down) {
        rows.receipts.push({
          id: newId("rcp", at), destinationId: destination.id, eventId: event.id, attempt: number, status, receivedAt: new Date(at),
        });
      }
      if (down) incidentId = noteOutage(destination.id, at, completedAt);

      const gaveUp = status !== 200 && (rejected || number >= app.policy.maxAttempts);
      if (status === 200 || gaveUp) {
        rows.deliveries.push({
          id: deliveryId,
          eventId: event.id,
          destinationId: destination.id,
          incidentId,
          status: gaveUp ? "failed" : "delivered",
          stopReason: gaveUp ? (rejected && !down ? "rejected" : "out_of_tries") : null,
          attemptCount: number,
          nextAttemptAt: null,
          finishedAt: new Date(completedAt),
          createdAt: new Date(arrivedAt),
          updatedAt: new Date(completedAt),
        });
        return { gaveUpAt: gaveUp ? completedAt : null, incidentId };
      }
      at = completedAt + jitteredWait(number, app.policy, random) * 1000;
      // Once the app is back, whatever is still waiting follows within seconds. See letWaitingFollow.
      if (down && at > app.outage!.to) at = Math.min(at, app.outage!.to + 500 + random() * 6000);
    }
  }

  function noteOutage(destinationId: string, failedAt: number, completedAt: number): string {
    const outage = rows.incidents.get(destinationId);
    if (!outage) {
      const app = apps[destinations.findIndex(({ id }) => id === destinationId)];
      const id = newId("inc", failedAt);
      rows.incidents.set(destinationId, {
        id, destinationId, startedAt: new Date(failedAt), lastFailureAt: new Date(completedAt), recoveredAt: new Date(app.outage!.to),
      });
      return id;
    }
    if (failedAt < (outage.startedAt as Date).getTime()) outage.startedAt = new Date(failedAt);
    if (completedAt > (outage.lastFailureAt as Date).getTime()) outage.lastFailureAt = new Date(completedAt);
    return outage.id;
  }

  const reported = new Set<string>();
  for (const { sample, at, rejectedByWarehouse } of arrivals(random, now, [smallOutage, bigOutage])) {
    const event = eventRow(sample, at, random);
    rows.events.push(event);
    for (const app of apps.filter(({ subscriptions }) => wants(subscriptions, sample.source, sample.type))) {
      const { gaveUpAt, incidentId } = deliver(event, app, at, rejectedByWarehouse && app.name === "Warehouse");
      const problem = incidentId ?? event.id;
      if (gaveUpAt === null || reported.has(problem)) continue;
      reported.add(problem);
      const alert = alertRow(event, app.name, problem, incidentId, gaveUpAt);
      rows.events.push(alert);
      deliver(alert, apps[3], gaveUpAt, false);
    }
  }

  await db.$transaction(async (tx) => {
    // Workers wait here instead of taking on something that is about to disappear.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`;
    // Emptying the tables needs all of them at once, and whoever is still busy holds some
    // while waiting for others. So this never insists: it lets go after a moment, gives
    // them time to finish, and tries again.
    await tx.$executeRaw`
      DO $$ BEGIN
        SET LOCAL lock_timeout = '200ms';
        WHILE clock_timestamp() < now() + interval '10 seconds' LOOP
          BEGIN
            TRUNCATE event, destination, replay, incident CASCADE;
            RETURN;
          EXCEPTION WHEN lock_not_available THEN
            PERFORM pg_sleep(random() / 10);
          END;
        END LOOP;
        RAISE EXCEPTION 'The database was too busy to start the demo over.';
      END $$`;
    await tx.destination.createMany({ data: destinations });
    await tx.event.createMany({ data: rows.events });
    await tx.incident.createMany({ data: [...rows.incidents.values()] });
    await tx.delivery.createMany({ data: rows.deliveries });
    await tx.attempt.createMany({ data: rows.attempts });
    await tx.simulatedReceipt.createMany({ data: rows.receipts });
  });
}

const ANSWERS: Record<number, string> = {
  200: '{"ok":true}',
  422: '{"error":"unknown field: discount_codes[0].kind"}',
  502: "<html><head><title>502 Bad Gateway</title></head><body>upstream connection failed</body></html>",
  503: '{"error":"service unavailable"}',
};

/** What arrived over the last day, in order. */
function arrivals(random: Random, now: number, outages: { from: number; to: number }[]) {
  const list: { sample: Sample; at: number; rejectedByWarehouse: boolean }[] = [];
  const add = (source: Sample["source"], type: string, at: number, purchase = makePurchase(random)) =>
    list.push({ sample: makeSample(source, type, random, new Date(at), purchase), at, rejectedByWarehouse: false });

  /** A sale is two events: Stripe has the money, then Shopify has the order. */
  const sale = (at: number) => {
    const purchase = makePurchase(random);
    add("stripe", random() < 0.7 ? "payment_intent.succeeded" : "checkout.session.completed", at, purchase);
    add("shopify", "orders/paid", at + 900 + random() * 4000, purchase);
  };

  for (let at = now - 23.8 * HOUR; at < now - 3 * MINUTE; at += (4 + random() * 9) * MINUTE) {
    const roll = random();
    if (roll < 0.62) sale(at);
    else if (roll < 0.72) add("stripe", pickFrom(random, SAMPLE_TYPES.stripe.slice(2)), at);
    else if (roll < 0.84) add("shopify", pickFrom(random, ["orders/create", "orders/cancelled", "products/update"]), at);
    else add("github", pickFrom(random, SAMPLE_TYPES.github), at);
  }
  // Things break when the store is busy.
  for (const { from, to } of outages) {
    for (let at = from + 5000; at < to - 30_000; at += (0.6 + random() * 1.3) * MINUTE) sale(at);
  }

  list.sort((a, b) => a.at - b.at);
  const lastOrder = list.findLast(({ sample, at }) => sample.type === "orders/paid" && at < now - 3 * HOUR);
  if (lastOrder) {
    lastOrder.rejectedByWarehouse = true;
    lastOrder.sample.body.discount_codes = [{ code: "MONSOON10", amount: "10.00", kind: "stackable" }];
  }
  return list;
}

const pickFrom = <T,>(random: Random, list: T[]): T => list[Math.floor(random() * list.length)];

function eventRow(sample: Sample, at: number, random: Random): Prisma.EventCreateManyInput {
  return {
    id: newId("evt", at),
    source: sample.source,
    sourceEventId:
      (sample.source === "stripe" && (sample.body.id as string)) ||
      sample.headers["x-shopify-webhook-id"] ||
      sample.headers["x-github-delivery"],
    type: sample.type,
    body: JSON.stringify(sample.body),
    headers: { "content-type": "application/json", ...sample.headers },
    ...describeEvent(sample.source, sample.body),
    // Providers do send some events more than once.
    duplicates: random() < 0.04 ? 1 : 0,
    receivedAt: new Date(at),
  };
}

function alertRow(event: Prisma.EventCreateManyInput, app: string, problem: string, incidentId: string | null, at: number) {
  const what = incidentId
    ? `Events are failing at ${app} and Relay has stopped retrying some of them.`
    : `${event.type} didn't reach ${app}, and Relay has stopped retrying it.`;
  return {
    id: newId("evt", at),
    source: RELAY_SOURCE,
    sourceEventId: `gave-up-on:${problem}`,
    type: ALERT_TYPE,
    body: JSON.stringify({
      type: ALERT_TYPE,
      text: `${what} ${appUrl()}/needs-you`,
      event: { id: event.id, source: event.source, type: event.type },
      incident_id: incidentId,
    }),
    headers: { "content-type": "application/json" },
    receivedAt: new Date(at),
  } satisfies Prisma.EventCreateManyInput;
}

const requestHeaders = (event: Prisma.EventCreateManyInput, deliveryId: string, number: number) => ({
  ...(event.headers as Record<string, string>),
  "user-agent": "Relay/1.0",
  "idempotency-key": event.id,
  "relay-event-id": event.id,
  "relay-event-source": event.source,
  "relay-event-type": event.type,
  "relay-delivery-id": deliveryId,
  "relay-attempt": String(number),
});
