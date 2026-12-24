import { afterEach, describe, expect, test, vi } from "vitest";
import { POST as runTidy } from "@/app/api/tidy/route";
import { POST as runWorker } from "@/app/api/worker/run/route";
import { STATE_FILTERS, type StateFilter } from "@/lib/states";
import { hasBearer } from "@/server/authorized";
import { db, withEncryption } from "@/server/db";
import { resetDemo } from "@/server/demo";
import { openOutages, settledOutages, singleFailures } from "@/server/queries/attention";
import { countEvents } from "@/server/queries/events";
import { getRegister } from "@/server/queries/overview";
import { setAside } from "@/server/replay";
import { isValidSession, newSession, SESSION_SECONDS } from "@/server/session";
import { tidy } from "@/server/tidy";
import { addDestination, currentDelivery, deliverDue, sendEvent, sendEvents, startApp, untilHeldUp } from "./support/helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("deleting old events", () => {
  test("only takes finished ones, however old the others are", async () => {
    const picky = await startApp(({ body }) => ({ status: body.includes("refuse me") ? 422 : 200 }));
    const app = await addDestination(picky.url, { subscriptions: ["stripe:payment_intent.*"] });
    const [, recent] = await sendEvents(2);
    await sendEvent({ type: "customer.created" }); // no app wants this one
    const { id: refused } = await sendEvent({ description: "refuse me" });
    await deliverDue();
    await db.destination.update({ where: { id: app.id }, data: { pausedAt: new Date() } });
    const { id: held } = await sendEvent();
    await db.$executeRaw`UPDATE event SET received_at = now() - interval '31 days' WHERE id <> ${recent}`;

    expect(await tidy()).toEqual({ deleted: 2, demoReset: false });
    expect((await db.event.findMany()).map(({ id }) => id).sort()).toEqual([recent, refused, held].sort());

    // Once someone has decided about it, it can go too.
    await setAside([(await currentDelivery(refused, app.id)).id]);
    expect(await tidy()).toMatchObject({ deleted: 1 });
    expect(await db.event.findUnique({ where: { id: refused } })).toBeNull();
  });
});

describe("the demo", () => {
  test("never replaces real events", async () => {
    await expect(resetDemo()).rejects.toThrow("DEMO_MODE");
    expect(await tidy()).toMatchObject({ demoReset: false });
    expect(await db.event.count()).toBe(0);
  });

  test("starts over when nobody has used it for most of a day, and not before", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await sendEvent();
    expect(await tidy()).toMatchObject({ demoReset: false });
    await db.$executeRaw`UPDATE event SET received_at = now() - interval '21 hours'`;
    expect(await tidy()).toMatchObject({ demoReset: true });
    expect(await db.event.count()).toBeGreaterThan(100);
  });

  test("starts over without getting in the way of a worker", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await addDestination("http://127.0.0.1:9");
    await sendEvent();

    // A worker locks the deliveries first and then looks at their events.
    let startingOver!: Promise<void>;
    await db.$transaction(async (worker) => {
      await worker.$executeRaw`UPDATE delivery SET updated_at = now()`;
      startingOver = resetDemo();
      await untilHeldUp(1);
      expect(await worker.event.count()).toBe(1);
    });
    await startingOver;
    expect(await db.event.count()).toBeGreaterThan(100);
  });

  test("tells a story that Relay itself could have written", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await resetDemo();
    const deliveries = await db.delivery.findMany({ include: { destination: true, attempts: { orderBy: { number: "asc" } } } });
    for (const { status, stopReason, attemptCount, attempts, destination } of deliveries) {
      expect(attempts.map(({ number }) => number)).toEqual(attempts.map((_, i) => i + 1));
      expect(attemptCount).toBe(attempts.length);
      expect(attempts.length).toBeLessThanOrEqual(destination.maxAttempts);
      expect(attempts.at(-1)!.outcome).toBe(status === "delivered" ? "delivered" : "http_error");
      if (stopReason === "out_of_tries") expect(attempts).toHaveLength(destination.maxAttempts);
    }

    // What the screens then make of it: one outage to act on, one that Relay handled, one odd event out.
    const [outage, ...others] = await openOutages();
    expect(others).toEqual([]);
    expect(outage.destination.name).toBe("Store API");
    expect(outage.events.needsYou).toBeGreaterThan(20);
    expect(await settledOutages(5)).toMatchObject([{ destination: { name: "Warehouse" }, events: { needsYou: 0, waiting: 0 } }]);
    expect(await singleFailures()).toMatchObject([{ stopReason: "rejected", destination: { name: "Warehouse" } }]);
    const { total, byState } = await getRegister("24h");
    expect(byState.needs_you).toBe(outage.events.needsYou + 1);

    // Every event is in exactly one of the choices the status filter offers.
    const counts = await Promise.all((Object.keys(STATE_FILTERS) as StateFilter[]).map((state) => countEvents({ state })));
    expect(counts.reduce((sum, { total }) => sum + total, 0)).toBe(total);
  });
});

describe("who gets in", () => {
  test("the connection to a database elsewhere is encrypted, even if its address doesn't ask for that", () => {
    const elsewhere = "postgresql://postgres.abc:pa%23ss@aws-0-eu.pooler.example.com:6543/postgres";
    expect(withEncryption(elsewhere)).toBe(`${elsewhere}?sslmode=no-verify`);
    expect(withEncryption(`${elsewhere}?sslmode=verify-full`)).toBe(`${elsewhere}?sslmode=verify-full`);
    expect(withEncryption("postgresql://me:me@127.0.0.1:5432/relay")).toBe("postgresql://me:me@127.0.0.1:5432/relay");
  });

  test("a session is only good for the password it was made with, and expires", () => {
    vi.useFakeTimers();
    const token = newSession("correct horse");
    expect(isValidSession(token, "correct horse")).toBe(true);
    expect(isValidSession(token, "changed since")).toBe(false);

    // Nobody can give themselves more time, because the expiry is signed too.
    const [expires, signature] = token.split(".");
    expect(isValidSession(`${Number(expires) + 1}.${signature}`, "correct horse")).toBe(false);
    for (const junk of [undefined, "", ".", "x", `${expires}.`, `${expires}`]) expect(isValidSession(junk, "correct horse")).toBe(false);

    vi.advanceTimersByTime(SESSION_SECONDS * 1000 + 1);
    expect(isValidSession(token, "correct horse")).toBe(false);
  });

  test("the scheduled calls are closed until a secret is set", () => {
    const call = (authorization?: string) => new Request("http://relay.test", { headers: authorization ? { authorization } : {} });
    expect(hasBearer(call("Bearer "), undefined)).toBe(false);
    expect(hasBearer(call("Bearer undefined"), undefined)).toBe(false);
    expect(hasBearer(call(), "made-up-secret")).toBe(false);
    expect(hasBearer(call("Bearer made-up-secreT"), "made-up-secret")).toBe(false);
    expect(hasBearer(call("Bearer made-up-secret"), "made-up-secret")).toBe(true);
  });

  test("the scheduled calls turn strangers away", async () => {
    const stranger = () => new Request("http://relay.test", { method: "POST", headers: { authorization: "Bearer guess-guess" } });
    for (const secret of ["", "made-up-secret"]) {
      vi.stubEnv("CRON_SECRET", secret);
      for (const address of [runWorker, runTidy]) expect((await address(stranger())).status).toBe(401);
    }
  });

  test("a web API that the host puts on the database finds nothing in it", async () => {
    await addDestination("http://127.0.0.1:9");
    await sendEvent();
    const open = await db.$queryRaw`
      SELECT relname FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity AND relname <> '_prisma_migrations'`;
    expect(open).toEqual([]);

    // What Supabase allows everyone who has the project's public key.
    const role = `visitor_${process.pid}_${Date.now()}`;
    await db.$executeRawUnsafe(`CREATE ROLE ${role}`);
    await db.$executeRawUnsafe(`GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role}`);
    const seen = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      return tx.$queryRaw`SELECT (SELECT count(*)::int FROM event) AS events, (SELECT count(*)::int FROM current_delivery) AS deliveries`;
    });
    expect(seen).toEqual([{ events: 0, deliveries: 0 }]);
    expect(await db.event.count()).toBe(1);
  });
});
