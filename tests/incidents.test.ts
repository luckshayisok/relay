import { describe, expect, test } from "vitest";
import { db } from "@/server/db";
import { replay, tryNow } from "@/server/replay";
import { addDestination, deliverDue, deliverUntilSettled, letTimePass, sendEvent, sendEvents, skipWaits, startApp } from "./support/helpers";

describe("spotting an outage", () => {
  test("two failing events are not one, three are", async () => {
    const app = await startApp(() => ({ status: 503 }));
    await addDestination(app.url);
    await sendEvents(2);
    await deliverDue();
    // The same two failing again still doesn't make it an outage.
    await skipWaits();
    await deliverDue();
    expect(await db.incident.count()).toBe(0);

    await sendEvent();
    await deliverDue();
    const incident = await db.incident.findFirstOrThrow({ include: { deliveries: true } });
    expect(incident.recoveredAt).toBeNull();
    // It reaches back to include the ones that failed before it was noticed.
    expect(incident.deliveries).toHaveLength(3);
  });

  test("ends when the app accepts something, and once everything arrived it stays over", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { maxAttempts: 10 });
    await sendEvents(5);
    await deliverDue();

    status = 200;
    await deliverUntilSettled();
    const ended = await db.incident.findFirstOrThrow();
    expect(ended.recoveredAt).not.toBeNull();

    status = 503;
    await sendEvents(3);
    await deliverDue();
    const [first, second] = await db.incident.findMany({ include: { deliveries: true }, orderBy: { startedAt: "asc" } });
    expect(first).toMatchObject({ id: ended.id, recoveredAt: ended.recoveredAt });
    expect(first.deliveries).toHaveLength(5);
    // The screens say "since", so it can't start while the app was fine.
    expect(second.startedAt.getTime()).toBeGreaterThan(ended.recoveredAt!.getTime());
    expect(second.recoveredAt).toBeNull();
    expect(second.deliveries).toHaveLength(3);
  });

  test("is limited to the app that is failing", async () => {
    const broken = await startApp(() => ({ status: 500 }));
    const healthy = await startApp();
    const brokenApp = await addDestination(broken.url);
    await addDestination(healthy.url);
    await sendEvents(6);
    await deliverDue();
    expect(await db.incident.findMany()).toMatchObject([{ destinationId: brokenApp.id }]);
  });
});

describe("when the app comes back", () => {
  /** Waits are over an hour, so within a test nothing is tried again unless something makes it. */
  const PATIENT = { baseDelaySec: 9000, maxDelaySec: 9000, maxAttempts: 10 };

  const tryOldest = async () => {
    const { id } = await db.delivery.findFirstOrThrow({ where: { status: "pending" }, orderBy: { event: { receivedAt: "asc" } } });
    await tryNow([id]);
    await deliverDue();
  };

  test("the first event that gets through brings the others with it", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { ...PATIENT, maxInFlight: 5 });
    await sendEvents(20);
    await deliverDue();
    await deliverDue();
    expect(app.received).toHaveLength(20);

    status = 200;
    await tryOldest();
    expect(await db.delivery.count({ where: { status: "delivered" } })).toBe(20);
    expect(app.received).toHaveLength(40);
    expect(app.peak).toBeLessThanOrEqual(5);
  });

  test("an app that falls over again isn't flooded, and the tries aren't used up", async () => {
    let accept = 0;
    const app = await startApp(() => ({ status: accept-- > 0 ? 200 : 503 }));
    await addDestination(app.url, PATIENT);
    await sendEvents(20);
    await deliverDue();

    accept = 1;
    await tryOldest();
    // One got through, two followed and failed. The other seventeen never moved.
    expect(app.received).toHaveLength(23);
    expect(await db.delivery.count({ where: { status: "pending", attemptCount: 1 } })).toBe(17);

    // They are still waiting, so when the app goes on failing this is still the same outage.
    await sendEvent();
    await deliverDue();
    const [outage, ...others] = await db.incident.findMany({ include: { deliveries: true } });
    expect(others).toEqual([]);
    expect(outage.recoveredAt).toBeNull();
    expect(outage.deliveries).toHaveLength(21);
  });

  test("an app that failed again after more than ten minutes is in a new outage", async () => {
    let accept = 0;
    const app = await startApp(() => ({ status: accept-- > 0 ? 200 : 503 }));
    await addDestination(app.url, PATIENT);
    await sendEvents(6);
    await deliverDue();
    accept = 1;
    await tryOldest();
    await letTimePass("11 minutes");

    await sendEvents(3);
    await deliverDue();
    expect(await db.incident.count()).toBe(2);
  });

  test("an event the app can't handle goes early once and then keeps its own schedule", async () => {
    let up = false;
    const app = await startApp(({ body }) => ({ status: up && !body.includes("poison") ? 200 : 500 }));
    await addDestination(app.url, PATIENT);
    const { id: poison } = await sendEvent({ note: "poison" });
    await sendEvents(12);
    await deliverDue();

    up = true;
    await db.$executeRaw`UPDATE delivery SET next_attempt_at = now() WHERE event_id <> ${poison} AND id = (SELECT max(id) FROM delivery)`;
    await deliverDue();
    expect(await db.delivery.count({ where: { status: "delivered" } })).toBe(12);
    expect(await db.delivery.findFirstOrThrow({ where: { eventId: poison } })).toMatchObject({ status: "pending", attemptCount: 2 });
  });

  test("an app that asked for less traffic doesn't get more", async () => {
    let status = 429;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, PATIENT);
    await sendEvents(5);
    await deliverDue();

    status = 200;
    await tryOldest();
    expect(await db.delivery.count({ where: { status: "delivered" } })).toBe(1);
    expect(app.received).toHaveLength(6);
  });
});

describe("alerts", () => {
  test("one outage sends one alert, however many events it catches", async () => {
    const broken = await startApp(() => ({ status: 503 }));
    const phone = await startApp();
    await addDestination(broken.url, { name: "Store API", maxAttempts: 1 });
    await addDestination(phone.url, { subscriptions: ["relay:*"] });
    await sendEvents(8);
    await deliverUntilSettled();

    // The first two failed before there was an outage to speak of, so they are
    // reported by themselves. The other six share one alert.
    const alerts = phone.received.map((request) => JSON.parse(request.body));
    expect(alerts.filter((alert) => alert.incident_id)).toHaveLength(1);
    expect(alerts.length).toBeLessThanOrEqual(3);
    expect(alerts[0].text).toContain("Store API");
  });

  test("an app that breaks again after everything was dealt with raises another one", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    const phone = await startApp();
    await addDestination(app.url, { maxAttempts: 2 });
    await addDestination(phone.url, { subscriptions: ["relay:*"] });

    for (const alertsSoFar of [1, 2]) {
      status = 503;
      await sendEvents(3);
      await deliverUntilSettled();
      expect(phone.received).toHaveLength(alertsSoFar);

      status = 200;
      const lost = await db.delivery.findMany({ where: { status: "failed", supersededAt: null } });
      await replay(lost.map(({ id }) => id), "incident", "test");
      await deliverUntilSettled();
    }
  });

  test("a broken alert channel doesn't cause more alerts", async () => {
    const broken = await startApp(() => ({ status: 500 }));
    await addDestination(broken.url, { maxAttempts: 1 });
    await addDestination(broken.url, { subscriptions: ["relay:*"], maxAttempts: 2 });
    await sendEvent();
    await deliverUntilSettled();
    expect(await db.event.count({ where: { source: "relay" } })).toBe(1);
  });

  test("an app that takes everything doesn't get alerts it never asked for", async () => {
    const broken = await startApp(() => ({ status: 500 }));
    await addDestination(broken.url, { maxAttempts: 1, subscriptions: ["*"] });
    await sendEvent();
    await deliverUntilSettled();
    expect(await db.event.count({ where: { source: "relay" } })).toBe(0);
  });
});
