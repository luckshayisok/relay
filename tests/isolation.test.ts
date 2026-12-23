import { describe, expect, test } from "vitest";
import { db } from "@/server/db";
import { addDestination, currentDelivery, deliverDue, sendEvent, sendEvents, startApp } from "./support/helpers";

describe("one event, several apps", () => {
  test("a failing app doesn't affect a healthy one", async () => {
    const healthy = await startApp();
    const broken = await startApp(() => ({ status: 500 }));
    const healthyApp = await addDestination(healthy.url);
    const brokenApp = await addDestination(broken.url);
    const { id, deliveries } = await sendEvent();
    expect(deliveries).toBe(2);
    await deliverDue();

    expect(await currentDelivery(id, healthyApp.id)).toMatchObject({ status: "delivered", attemptCount: 1 });
    expect(await currentDelivery(id, brokenApp.id)).toMatchObject({ status: "pending", attemptCount: 1 });
  });

  test("a slow app with a backlog doesn't hold up a fast one", async () => {
    const slow = await startApp(() => ({ delayMs: 400 }));
    const fast = await startApp();
    await addDestination(slow.url, { maxInFlight: 3 });
    await addDestination(fast.url);
    await sendEvents(15);

    const started = Date.now();
    await deliverDue();

    // 15 events in groups of 3 at 400 ms each is two seconds of work for the slow
    // app. The fast one shouldn't wait for any of it.
    expect(slow.received).toHaveLength(15);
    expect(fast.received).toHaveLength(15);
    expect(Math.max(...fast.received.map(({ at }) => at)) - started).toBeLessThan(1000);
    expect(slow.peak).toBe(3);
  });

  test("the limit per app holds when several workers run at once", async () => {
    const app = await startApp(() => ({ delayMs: 50 }));
    await addDestination(app.url, { maxInFlight: 4 });
    await sendEvents(40);
    await Promise.all([deliverDue(), deliverDue(), deliverDue(), deliverDue()]);

    expect(app.peak).toBeLessThanOrEqual(4);
    // And nobody sent the same event twice.
    expect(app.received).toHaveLength(40);
    expect(new Set(app.received.map((request) => request.headers["relay-event-id"])).size).toBe(40);
  });

  test("a paused app gets nothing until it resumes, then gets everything", async () => {
    const app = await startApp();
    const { id } = await addDestination(app.url, { pausedAt: new Date() });
    await sendEvents(3);
    await deliverDue();
    expect(app.received).toHaveLength(0);

    await db.destination.update({ where: { id }, data: { pausedAt: null } });
    await deliverDue();
    expect(app.received).toHaveLength(3);
  });
});
