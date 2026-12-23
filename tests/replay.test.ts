import { describe, expect, test } from "vitest";
import { db } from "@/server/db";
import { replay, sendToDestination, setAside, tryNow } from "@/server/replay";
import { addDestination, currentDelivery, deliverDue, deliverUntilSettled, sendEvent, sendEvents, startApp } from "./support/helpers";

const failedIds = async () =>
  (await db.delivery.findMany({ where: { status: "failed", supersededAt: null } })).map(({ id }) => id);

async function appThatWasDown(settings = {}) {
  const app = await startApp(() => ({ status: 500 }));
  const destination = await addDestination(app.url, { maxAttempts: 2, ...settings });
  const bringBack = () => {
    app.answer = () => ({});
    app.received.length = 0;
  };
  return { app, destination, bringBack };
}

describe("replaying", () => {
  test("adds a new delivery and leaves the original history alone", async () => {
    const { app, destination, bringBack } = await appThatWasDown();
    const { id: eventId } = await sendEvent();
    await deliverUntilSettled();
    const original = await currentDelivery(eventId, destination.id);
    bringBack();

    expect(await replay([original.id], "single", "riya")).toEqual({ started: 1, skipped: 0 });
    await deliverDue();

    const after = await db.delivery.findUniqueOrThrow({
      where: { id: original.id },
      include: { attempts: { orderBy: { number: "asc" } } },
    });
    expect(after).toMatchObject({ status: "failed", stopReason: "out_of_tries", supersededAt: expect.any(Date) });
    expect(after.attempts).toEqual(original.attempts);

    const renewed = await currentDelivery(eventId, destination.id);
    expect(renewed).toMatchObject({ status: "delivered", attemptCount: 1, replayId: expect.any(String) });
    // Same event id as before, so an app that already handled it can say so.
    expect(app.received[0].headers).toMatchObject({ "idempotency-key": eventId, "relay-replay-id": renewed.replayId });
  });

  test("twenty people pressing the button at once causes one replay", async () => {
    const { app, bringBack } = await appThatWasDown();
    await sendEvent();
    await deliverUntilSettled();
    const ids = await failedIds();
    bringBack();

    const results = await Promise.all(Array.from({ length: 20 }, () => replay(ids, "single", "riya")));
    expect(results.filter(({ started }) => started === 1)).toHaveLength(1);
    expect(await db.replay.count()).toBe(1);
    await deliverDue();
    expect(app.received).toHaveLength(1);
  });

  test("hundreds of events go out once each, oldest first, without flooding the app", async () => {
    const { app, bringBack } = await appThatWasDown({ maxAttempts: 1, maxInFlight: 5 });
    const eventIds = await sendEvents(300);
    await deliverUntilSettled();
    bringBack();

    expect(await replay(await failedIds(), "selection", "riya")).toEqual({ started: 300, skipped: 0 });
    await deliverDue();

    const order = app.received.map((request) => request.headers["relay-event-id"] as string);
    expect(new Set(order).size).toBe(300);
    expect(order).toHaveLength(300);
    expect(app.peak).toBeLessThanOrEqual(5);
    // Five at a time can overtake each other slightly, but not by much.
    const furthest = Math.max(...order.map((id, position) => Math.abs(eventIds.indexOf(id) - position)));
    expect(furthest).toBeLessThan(15);
    expect(await failedIds()).toHaveLength(0);
  });

  test("one app's replay doesn't touch another app's delivery", async () => {
    const { destination, bringBack } = await appThatWasDown();
    const healthy = await startApp();
    const healthyApp = await addDestination(healthy.url);
    const { id: eventId } = await sendEvent();
    await deliverUntilSettled();
    const before = await currentDelivery(eventId, healthyApp.id);
    bringBack();

    await replay([(await currentDelivery(eventId, destination.id)).id], "single", "riya");
    await deliverDue();
    expect(await currentDelivery(eventId, healthyApp.id)).toEqual(before);
    expect(healthy.received).toHaveLength(1);
  });

  test("leaves alone what is already on its way", async () => {
    const { destination } = await appThatWasDown();
    const { id: eventId } = await sendEvent();
    await deliverDue();
    const waiting = await currentDelivery(eventId, destination.id);
    expect(waiting.status).toBe("pending");
    expect(await replay([waiting.id], "single", "riya")).toEqual({ started: 0, skipped: 1 });
    expect(await db.replay.count()).toBe(0);
  });
});

describe("the other ways to act on a delivery", () => {
  test("a new app can be sent past events, without repeating any it has had", async () => {
    const eventIds = await sendEvents(4);
    const app = await startApp();
    const { id } = await addDestination(app.url);
    const { id: alreadyArrived } = await sendEvent();
    await deliverDue();

    const result = await sendToDestination([...eventIds, alreadyArrived], id, "riya");
    expect(result).toEqual({ started: 4, skipped: 1 });
    await deliverDue();
    expect(app.received).toHaveLength(5);
  });

  test("trying now skips the wait and stays the same delivery", async () => {
    const { app, destination, bringBack } = await appThatWasDown();
    const { id: eventId } = await sendEvent();
    await deliverDue();
    const waiting = await currentDelivery(eventId, destination.id);
    bringBack();
    await deliverDue();
    expect(app.received).toHaveLength(0);

    expect(await tryNow([waiting.id])).toBe(1);
    await deliverDue();
    expect(await currentDelivery(eventId, destination.id)).toMatchObject({ id: waiting.id, status: "delivered", attemptCount: 2 });
  });

  test("an event set aside can still be replayed later", async () => {
    const { bringBack, app } = await appThatWasDown();
    await sendEvent();
    await deliverUntilSettled();
    const ids = await failedIds();
    expect(await setAside(ids)).toBe(1);
    expect(await failedIds()).toHaveLength(0);
    bringBack();
    expect(await replay(ids, "single", "riya")).toMatchObject({ started: 1 });
    await deliverDue();
    expect(app.received).toHaveLength(1);
  });
});
