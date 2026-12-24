import { type ChildProcess, spawn } from "node:child_process";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { db } from "@/server/db";
import { claimDue, type Job } from "@/server/delivery/claim";
import { send } from "@/server/delivery/send";
import { settle } from "@/server/delivery/settle";
import { addDestination, currentDelivery, deliverDue, sendEvent, startApp, untilHeldUp } from "./support/helpers";

/** The real `npm run worker`, in its own process, so it can be killed. */
function startWorker(): ChildProcess {
  const worker = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    env: { ...process.env, LEASE_GRACE_MS: "300" },
    stdio: "ignore",
  });
  onTestFinished(() => void worker.kill("SIGKILL"));
  return worker;
}

const expireLeases = () => db.$executeRaw`UPDATE delivery SET lease_until = now() - interval '1 second'`;

describe("a worker that dies", () => {
  test("in the middle of a request doesn't lose the event", async () => {
    // The first request never gets an answer. The app has received it, though.
    const app = await startApp(() => (app.received.length === 1 ? { delayMs: 60_000 } : {}));
    const destination = await addDestination(app.url, { timeoutMs: 1000 });
    const { id } = await sendEvent();

    const first = startWorker();
    await vi.waitFor(() => expect(app.received).toHaveLength(1), { timeout: 10_000 });
    first.kill("SIGKILL");
    expect(await currentDelivery(id, destination.id)).toMatchObject({
      status: "delivering",
      attempts: [{ outcome: null, completedAt: null }],
    });

    startWorker();
    await vi.waitFor(async () => expect((await currentDelivery(id, destination.id)).status).toBe("delivered"), {
      timeout: 10_000,
    });

    // The interrupted try is still in the history, and says what is known about it.
    const { attempts } = await currentDelivery(id, destination.id);
    expect(attempts.map((attempt) => attempt.outcome)).toEqual(["abandoned", "delivered"]);
    // The app did get the event twice, with the same key both times.
    expect(app.received.map((request) => request.headers["idempotency-key"])).toEqual([id, id]);
  });
});

describe("leases", () => {
  test("a delivery someone is working on can't be claimed again", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    expect(await claimDue(10)).toHaveLength(1);
    expect(await claimDue(10)).toHaveLength(0);
  });

  test("an expired one can", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    await claimDue(10);
    await expireLeases();
    const [again] = await claimDue(10);
    expect(again.number).toBe(2);
  });

  test("a worker that wakes up too late can't overwrite the newer result", async () => {
    let status = 500;
    const app = await startApp(() => ({ status }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();

    const [stale] = await claimDue(10);
    const lateResult = await send(stale);
    await expireLeases();
    status = 200;
    await deliverDue();
    expect(await settle(stale, lateResult)).toBe(false);

    const delivery = await currentDelivery(id, destination.id);
    expect(delivery.status).toBe("delivered");
    expect(delivery.attempts.map((attempt) => attempt.responseStatus)).toEqual([500, 200]);
  });

  test("a late result and the worker that takes over can't lock each other out", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    const [stale] = await claimDue(10);
    const lateResult = await send(stale);
    await expireLeases();

    // Both need the same delivery. It is held here until both are waiting for it.
    let takingOver!: Promise<Job[]>, late!: Promise<boolean>;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM delivery FOR UPDATE`;
      takingOver = claimDue(10);
      await untilHeldUp(1);
      late = settle(stale, lateResult);
      await untilHeldUp(2);
    });
    expect(await Promise.all([takingOver, late])).toMatchObject([[{ number: 2 }], false]);
  });
});
