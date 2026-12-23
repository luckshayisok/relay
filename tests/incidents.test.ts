import { describe, expect, test } from "vitest";
import { db } from "@/server/db";
import { addDestination, deliverDue, deliverUntilSettled, sendEvent, sendEvents, skipWaits, startApp } from "./support/helpers";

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

  test("ends when the app accepts something, and a relapse is the same outage", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { maxAttempts: 10 });
    await sendEvents(5);
    await deliverDue();

    status = 200;
    await deliverUntilSettled();
    const [ended] = await db.incident.findMany();
    expect(ended.recoveredAt).not.toBeNull();

    status = 503;
    await sendEvents(3);
    await deliverDue();
    const incidents = await db.incident.findMany({ include: { deliveries: true } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0].recoveredAt).toBeNull();
    expect(incidents[0].deliveries).toHaveLength(8);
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
