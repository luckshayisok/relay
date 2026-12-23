/**
 * `npm run load`: 100 events at once, against the real thing. Run `npm run build` first.
 *
 * Starts a private copy of everything on this computer: Postgres, the production web
 * server, the worker, and two receiving apps, of which one is broken. Halfway through
 * it kills the worker without warning. Then it checks the database and the apps, not
 * what Relay says about itself.
 *
 * `npm run load -- https://relay.example.com` sends 100 events to a Relay that is
 * already running instead, and follows them until every one has settled. If that Relay
 * has a password, set RELAY_PASSWORD to it.
 */
import { type ChildProcess, spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { makeSample } from "../src/lib/samples";
import { newSession, SESSION_COOKIE } from "../src/server/session";
import { copyDatabase, freePort, temporaryPostgres } from "./postgres";

const EVENTS = 100;
const WITHIN_MS = 10_000;
const LANES = 25;

let failures = 0;
function check(claim: string, holds: boolean, detail = "") {
  if (!holds) failures++;
  console.log(`${holds ? "  ok  " : " FAIL "} ${claim}${detail ? ` (${detail})` : ""}`);
}

async function until(done: () => Promise<boolean> | boolean, what: string, limitMs = 30_000) {
  const deadline = Date.now() + limitMs;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`Gave up waiting: ${what}`);
    await sleep(100);
  }
}

type Sent = { body: string; status: number; id: string; duplicate: boolean; ms: number };

/** Sends each body as Stripe would, many at the same time. */
async function sendAll(base: string, bodies: string[], onSent: (count: number) => void = () => {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      while (next < bodies.length) {
        const body = bodies[next++];
        const started = performance.now();
        const response = await fetch(`${base}/ingest/stripe`, { method: "POST", headers: { "content-type": "application/json" }, body });
        const answer = await response.json();
        sent.push({ body, status: response.status, id: answer.id, duplicate: answer.duplicate, ms: performance.now() - started });
        onSent(sent.length);
      }
    }),
  );
  return sent;
}

const makeBodies = () => Array.from({ length: EVENTS }, () => JSON.stringify(makeSample("stripe", "payment_intent.succeeded").body));

/** Reports how fast the events were taken in, and returns the ids Relay gave them. */
function checkIntake(sent: Sent[], tookMs: number): string[] {
  const accepted = sent.filter(({ status }) => status === 200);
  const times = sent.map(({ ms }) => ms).sort((a, b) => a - b);
  check(
    `accepted ${EVENTS} events within ${WITHIN_MS / 1000} seconds`,
    accepted.length === EVENTS && tookMs < WITHIN_MS,
    `${accepted.length} in ${(tookMs / 1000).toFixed(1)} s, half within ${times[EVENTS / 2].toFixed(0)} ms, slowest ${times.at(-1)!.toFixed(0)} ms`,
  );
  return accepted.map(({ id }) => id);
}

async function againstRunning(base: string) {
  const started = performance.now();
  const ids = checkIntake(await sendAll(base, makeBodies()), performance.now() - started);

  type Progress = { states: Record<string, string>; apps: { name: string; arrived: number; needsYou: number; total: number }[] };
  const password = process.env.RELAY_PASSWORD;
  const headers: HeadersInit = password ? { cookie: `${SESSION_COOKIE}=${newSession(password)}` } : {};
  const ask = async (): Promise<Progress> => {
    const response = await fetch(`${base}/api/progress`, { method: "POST", headers, body: JSON.stringify(ids) });
    if (response.status === 401) throw new Error("The events were sent, but this Relay has a password. Set RELAY_PASSWORD to follow them.");
    return response.json();
  };
  let progress = await ask();
  check("recorded every accepted event", Object.keys(progress.states).length === ids.length, `${Object.keys(progress.states).length}`);

  const moving = () => Object.values(progress.states).filter((state) => state === "sending" || state === "retrying").length;
  const deadline = Date.now() + 45_000;
  while (moving() > 0 && Date.now() < deadline) {
    await sleep(1000);
    progress = await ask();
  }
  for (const { name, arrived, needsYou, total } of progress.apps) console.log(`       ${name}: ${arrived} of ${total} arrived, ${needsYou} need someone`);
  if (moving() > 0) console.log(`       ${moving()} are still being retried, which is right if you made an app fail.`);
}

/** A receiving app that remembers what it got. `answer` can change while it runs. */
async function startApp(status: number) {
  const app = { url: "", status, received: [] as { eventId: string; body: string; at: number }[], stop: () => server.close() };
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request.setEncoding("utf8")) body += chunk;
    app.received.push({ eventId: String(request.headers["relay-event-id"]), body, at: performance.now() });
    await sleep(25);
    response.writeHead(app.status).end(app.status === 200 ? "ok" : "service unavailable");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  app.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks`;
  return app;
}

async function againstPrivateCopy() {
  const postgres = await temporaryPostgres();
  const port = await freePort();
  const base = `http://localhost:${port}`;
  Object.assign(process.env, {
    DATABASE_URL: await copyDatabase(postgres.port), PORT: String(port), APP_URL: base, NODE_ENV: "production",
    DELIVERY_MODE: "worker", ALLOW_PRIVATE_DESTINATIONS: "true", LEASE_GRACE_MS: "1000", STRIPE_WEBHOOK_SECRET: "", RELAY_PASSWORD: "",
  });
  const { db } = await import("../src/server/db");
  const { replay } = await import("../src/server/replay");
  const { newId } = await import("../src/lib/ids");

  const healthy = await startApp(200);
  const broken = await startApp(503);
  const children: ChildProcess[] = [];
  const start = (...args: string[]) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "ignore", "inherit"] });
    children.push(child);
    return child;
  };

  try {
    for (const [name, url] of [["Healthy", healthy.url], ["Broken", broken.url]]) {
      await db.destination.create({
        data: { id: newId("dst"), name, url, subscriptions: ["stripe:*"], timeoutMs: 2000, maxAttempts: 3, baseDelaySec: 1, maxDelaySec: 2, maxInFlight: 10 },
      });
    }
    start("node_modules/next/dist/bin/next", "start", "--port", String(port));
    let worker = start("--import", "tsx", "src/worker.ts");
    await until(() => fetch(`${base}/ingest/stripe`).then(() => true, () => false), "the web server to start");

    const bodies = makeBodies();
    const started = performance.now();
    const sent = await sendAll(base, bodies, (count) => {
      if (count !== EVENTS / 2) return;
      worker.kill("SIGKILL");
      worker = start("--import", "tsx", "src/worker.ts");
    });
    const ids = checkIntake(sent, performance.now() - started);
    const repeats = await sendAll(base, bodies.slice(0, 10));
    check("recognised events that were sent twice", repeats.every(({ duplicate }) => duplicate));

    const events = await db.event.findMany({ include: { deliveries: true } });
    const bodyOf = new Map(events.map(({ id, body }) => [id, body]));
    check("recorded every accepted event, character for character", events.length === ids.length && sent.every(({ id, body }) => bodyOf.get(id) === body), `${events.length} in the database`);
    check("created one delivery per event and app", events.every(({ deliveries }) => new Set(deliveries.map(({ destinationId }) => destinationId)).size === 2 && deliveries.length === 2));

    const reached = (app: typeof healthy) => new Set(app.received.map(({ eventId }) => eventId)).size;
    await until(() => reached(healthy) === EVENTS, "the healthy app to have everything");
    const lastArrival = Math.max(...healthy.received.map(({ at }) => at));
    check("the healthy app got all of them, while the other one failed and the worker was killed", true, `last one ${((lastArrival - started) / 1000).toFixed(1)} s after the first was sent`);

    const gaveUp = () => db.delivery.count({ where: { status: "failed", stopReason: "out_of_tries" } });
    await until(async () => (await gaveUp()) === EVENTS, "Relay to run out of tries for the broken app");
    const tries = await db.attempt.groupBy({ by: ["deliveryId"], where: { outcome: { not: "delivered" } }, _count: true });
    check("kept a record of every try at the broken app", tries.length >= EVENTS && tries.filter(({ _count }) => _count >= 3).length >= EVENTS, `${tries.reduce((sum, { _count }) => sum + _count, 0)} tries`);

    broken.status = 200;
    broken.received.length = 0;
    const failed = await db.delivery.findMany({ where: { status: "failed" }, select: { id: true } });
    // Two people press the button at the same moment.
    const [first, second] = await Promise.all([1, 2].map(() => replay(failed.map(({ id }) => id), "selection", "load test")));
    check("replaying twice at once still sends each event once", first.started + second.started === EVENTS);
    await until(async () => (await db.delivery.count({ where: { supersededAt: null, status: "delivered" } })) === EVENTS * 2, "the replayed events to arrive");
    check("every event reached the app that had been broken", reached(broken) === EVENTS && broken.received.length === EVENTS, `${broken.received.length} requests`);
    check("the failed tries are still on record", (await db.delivery.count({ where: { status: "failed", supersededAt: { not: null } } })) === EVENTS);
  } finally {
    for (const child of children) child.kill("SIGKILL");
    healthy.stop();
    broken.stop();
    await db.$disconnect();
    await postgres.stop();
  }
}

const running = process.argv[2]?.replace(/\/$/, "");
await (running ? againstRunning(running) : againstPrivateCopy());
console.log(failures === 0 ? "\nEverything held." : `\n${failures} of the claims above did not hold.`);
process.exitCode = failures === 0 ? 0 : 1;
