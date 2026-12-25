import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { newId } from "@/lib/ids";
import { db } from "@/server/db";
import { drain } from "@/server/delivery/worker";
import { acceptWebhook } from "@/server/ingest";

export type Received = { headers: http.IncomingHttpHeaders; body: string; at: number };
type Answer = { status?: number; body?: string; headers?: Record<string, string>; delayMs?: number };

/** A small web app to deliver to. Change `answer` to make it misbehave. */
export async function startApp(answer: (request: Received) => Answer = () => ({})) {
  const app = {
    url: "",
    received: [] as Received[],
    /** The most requests it was handling at the same moment. */
    peak: 0,
    answer,
    stop: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
  let open = 0;
  const server = http.createServer(async (request, response) => {
    open++;
    app.peak = Math.max(app.peak, open);
    response.once("close", () => open--);

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const received = { headers: request.headers, body: Buffer.concat(chunks).toString("utf8"), at: Date.now() };
    app.received.push(received);

    const { status = 200, body = "ok", headers = {}, delayMs = 0 } = app.answer(received);
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    response.writeHead(status, headers).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  app.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks`;
  onTestFinished(app.stop);
  return app;
}

/** Tries again after 100 seconds, so nothing retries by itself during a test. */
export async function addDestination(url: string, settings: Partial<Prisma.DestinationUncheckedCreateInput> = {}) {
  return db.destination.create({
    data: {
      id: newId("dst"),
      name: `App ${newId("n").slice(-6)}`,
      url,
      subscriptions: ["*"],
      timeoutMs: 2000,
      maxAttempts: 3,
      baseDelaySec: 100,
      maxDelaySec: 1000,
      ...settings,
    },
  });
}

let count = 0;
export const stripeEvent = (overrides: Record<string, unknown> = {}) => ({
  id: `evt_test${++count}`,
  object: "event",
  type: "payment_intent.succeeded",
  data: { object: { id: "pi_1", amount: 12900, currency: "usd", receipt_email: "maya.iyer@example.com" } },
  ...overrides,
});

export function sendEvent(overrides: Record<string, unknown> = {}) {
  return acceptWebhook(
    "stripe",
    new Headers({ "content-type": "application/json" }),
    JSON.stringify(stripeEvent(overrides)),
  );
}

export async function sendEvents(howMany: number) {
  const receipts = [];
  for (let i = 0; i < howMany; i++) receipts.push(await sendEvent());
  return receipts.map(({ id }) => id);
}

/** Runs the worker until nothing is due. */
export const deliverDue = () => drain({ budgetMs: 15_000 });

/** Skips the waiting between tries. */
export const skipWaits = () =>
  db.$executeRaw`UPDATE delivery SET next_attempt_at = now() WHERE status = 'pending'`;

/** Moves everything known about the apps this far into the past. */
export async function letTimePass(howLong: string) {
  await db.$executeRaw`
    UPDATE incident SET started_at = started_at - ${howLong}::interval, recovered_at = recovered_at - ${howLong}::interval`;
  await db.$executeRaw`
    UPDATE attempt SET started_at = started_at - ${howLong}::interval, completed_at = completed_at - ${howLong}::interval`;
}

export async function deliverUntilSettled() {
  while ((await db.delivery.count({ where: { status: { in: ["pending", "delivering"] } } })) > 0) {
    await skipWaits();
    await deliverDue();
  }
}

/** Waits until this many transactions are held up by a lock someone else has. */
export const untilHeldUp = (howMany: number) =>
  vi.waitFor(
    async () => {
      const heldUp = await db.$queryRaw`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      expect(heldUp).toHaveLength(howMany);
    },
    { timeout: 7000 },
  );

/** The live delivery of an event to a destination, with its tries in order. */
export const currentDelivery = (eventId: string, destinationId: string) =>
  db.delivery.findFirstOrThrow({
    where: { eventId, destinationId, supersededAt: null },
    include: { attempts: { orderBy: { number: "asc" } } },
  });
