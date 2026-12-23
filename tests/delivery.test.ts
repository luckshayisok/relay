import { describe, expect, test, vi } from "vitest";
import { RETRY_PRESETS } from "@/lib/retry";
import { db } from "@/server/db";
import {
  addDestination, currentDelivery, deliverDue, deliverUntilSettled, sendEvent, skipWaits, startApp,
} from "./support/helpers";

describe("a successful delivery", () => {
  test("sends the original body with headers the app can deduplicate on", async () => {
    const app = await startApp();
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();

    const event = await db.event.findUniqueOrThrow({ where: { id } });
    expect(app.received).toHaveLength(1);
    expect(app.received[0].body).toBe(event.body);
    expect(app.received[0].headers).toMatchObject({
      "idempotency-key": id,
      "relay-event-id": id,
      "relay-event-type": "payment_intent.succeeded",
      "relay-attempt": "1",
    });
    const delivery = await currentDelivery(id, destination.id);
    expect(delivery).toMatchObject({ status: "delivered", nextAttemptAt: null, leaseUntil: null });
    expect(delivery.attempts).toMatchObject([{ number: 1, outcome: "delivered", responseStatus: 200, responseBody: "ok" }]);
  });

  test("is never sent again", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    await deliverDue();
    await skipWaits();
    await deliverDue();
    expect(app.received).toHaveLength(1);
  });

  test("signs the request when a secret is set, and keeps the signature out of the log", async () => {
    vi.stubEnv("RELAY_SIGNING_SECRET", "a-long-secret");
    const app = await startApp();
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();
    vi.unstubAllEnvs();

    expect(app.received[0].headers["relay-signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    const [attempt] = (await currentDelivery(id, destination.id)).attempts;
    expect(attempt.requestHeaders).toMatchObject({ "relay-signature": "(hidden)" });
  });
});

describe("a failed delivery", () => {
  test("records the answer and tries again after a growing wait", async () => {
    const app = await startApp(() => ({ status: 503, body: "restarting" }));
    const destination = await addDestination(app.url, { ...RETRY_PRESETS.standard });
    const { id } = await sendEvent();

    for (const [attempt, longestWait] of [[1, 15], [2, 30], [3, 60]]) {
      await skipWaits();
      await deliverDue();
      const delivery = await currentDelivery(id, destination.id);
      expect(delivery.status).toBe("pending");
      expect(delivery.attempts).toHaveLength(attempt);
      expect(delivery.attempts.at(-1)).toMatchObject({ outcome: "http_error", responseStatus: 503, responseBody: "restarting" });

      const waitSec = (delivery.nextAttemptAt!.getTime() - delivery.attempts.at(-1)!.completedAt!.getTime()) / 1000;
      expect(waitSec).toBeGreaterThanOrEqual(longestWait / 2 - 0.1);
      expect(waitSec).toBeLessThanOrEqual(longestWait + 0.1);
    }
  });

  test("stops after the last allowed try and asks for a person", async () => {
    const app = await startApp(() => ({ status: 500 }));
    const destination = await addDestination(app.url, { maxAttempts: 3 });
    const { id } = await sendEvent();
    await deliverUntilSettled();

    expect(app.received).toHaveLength(3);
    const delivery = await currentDelivery(id, destination.id);
    expect(delivery).toMatchObject({ status: "failed", stopReason: "out_of_tries", nextAttemptAt: null });
    // Every try carried the same key, so an app that did half the work can tell.
    expect(new Set(app.received.map((request) => request.headers["idempotency-key"]))).toEqual(new Set([id]));
  });

  test("stops at once when the app rejects the event itself", async () => {
    const app = await startApp(() => ({ status: 422, body: "unknown currency" }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverUntilSettled();

    expect(app.received).toHaveLength(1);
    expect(await currentDelivery(id, destination.id)).toMatchObject({ status: "failed", stopReason: "rejected" });
  });

  test("recovers by itself when the app comes back", async () => {
    let up = false;
    const app = await startApp(() => ({ status: up ? 200 : 503 }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();
    up = true;
    await deliverUntilSettled();

    const delivery = await currentDelivery(id, destination.id);
    expect(delivery.status).toBe("delivered");
    expect(delivery.attempts.map((attempt) => attempt.responseStatus)).toEqual([503, 200]);
  });

  test("waits as long as the app asks in Retry-After", async () => {
    const app = await startApp(() => ({ status: 429, headers: { "retry-after": "900" } }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();
    const { nextAttemptAt } = await currentDelivery(id, destination.id);
    expect((nextAttemptAt!.getTime() - Date.now()) / 1000).toBeGreaterThan(880);
  });

  test("tells a timeout from a refused connection", async () => {
    const slow = await startApp(() => ({ delayMs: 5000 }));
    const slowApp = await addDestination(slow.url, { timeoutMs: 300 });
    const gone = await startApp();
    const goneApp = await addDestination(gone.url);
    await gone.stop();
    const { id } = await sendEvent();
    await deliverDue();

    const [timeout] = (await currentDelivery(id, slowApp.id)).attempts;
    expect(timeout).toMatchObject({ outcome: "timeout", responseStatus: null });
    expect(timeout.durationMs).toBeGreaterThanOrEqual(290);
    const [refused] = (await currentDelivery(id, goneApp.id)).attempts;
    expect(refused).toMatchObject({ outcome: "network_error", errorCode: "ECONNREFUSED" });
  });

  test("copes with a huge answer full of null characters", async () => {
    const app = await startApp(() => ({ status: 500, body: "\0".repeat(200_000) }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();
    const [attempt] = (await currentDelivery(id, destination.id)).attempts;
    expect(attempt.responseStatus).toBe(500);
    expect(attempt.responseBody).toHaveLength(4096);
  });

  test("doesn't follow redirects", async () => {
    const elsewhere = await startApp();
    const app = await startApp(() => ({ status: 302, headers: { location: elsewhere.url } }));
    const destination = await addDestination(app.url);
    const { id } = await sendEvent();
    await deliverDue();
    expect(elsewhere.received).toHaveLength(0);
    expect(await currentDelivery(id, destination.id)).toMatchObject({ status: "failed", stopReason: "rejected" });
  });
});
