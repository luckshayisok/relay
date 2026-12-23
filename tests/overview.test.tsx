import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Verdict } from "@/app/(app)/verdict";
import { db } from "@/server/db";
import { openOutages, settledOutages, singleFailures } from "@/server/queries/attention";
import { listDestinations } from "@/server/queries/destinations";
import { getRegister, stalledSince } from "@/server/queries/overview";
import { replay, setAside } from "@/server/replay";
import { addDestination, deliverDue, deliverUntilSettled, sendEvent, sendEvents, skipWaits, startApp } from "./support/helpers";

/** The top of the overview as someone would read it, made from the same queries as the page. */
async function overview(): Promise<string> {
  const [register, outages, singles, stalled, destinations] = await Promise.all([
    getRegister("24h"), openOutages(), singleFailures(), stalledSince(), listDestinations(),
  ]);
  const html = renderToStaticMarkup(
    <Verdict register={register} during="24 hours" outages={outages} singles={singles} stalled={stalled} destinations={destinations} />,
  );
  return html.replace(/<\/(h1|p|a|button)>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
}

const failedIds = async () => (await db.delivery.findMany({ where: { status: "failed", supersededAt: null } })).map(({ id }) => id);

describe("when nothing needs doing", () => {
  test("says so, and only claims a first-time success if it was one", async () => {
    let status = 200;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url);
    await sendEvents(2);
    await deliverDue();
    expect(await overview()).toContain("Every event is accounted for. 2 events arrived in the last 24 hours. All of them got through first time.");

    status = 503;
    await sendEvent();
    await deliverDue();
    status = 200;
    await deliverUntilSettled();
    expect(await overview()).toContain("3 events arrived in the last 24 hours. 1 needed more than one try, but it got there.");
  });

  test("doesn't call an event delivered when no app was set to receive it", async () => {
    await sendEvents(2);
    const nobodyYet = await overview();
    expect(nobodyYet).toContain("Recorded, but not going anywhere yet.");
    expect(nobodyYet).toContain("Add a destination");

    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    await deliverDue();
    expect(await overview()).not.toContain("got through first time");
  });

  test("mentions what it is holding for a paused app", async () => {
    const app = await startApp();
    await addDestination(app.url, { name: "Warehouse", pausedAt: new Date() });
    await sendEvents(2);
    expect(await overview()).toContain("Warehouse is paused, so Relay is holding 2 events until you resume it.");
  });
});

describe("while an app is down", () => {
  test("says that Relay is on it, and until when", async () => {
    const app = await startApp(() => ({ status: 503 }));
    await addDestination(app.url, { name: "Store API" });
    await sendEvents(3);
    await deliverDue();
    const text = await overview();
    expect(text).toContain("Store API isn’t answering. Relay is holding on to 3 events for it and keeps trying, so there’s nothing for you to do yet.");
    expect(text).toMatch(/If it isn’t back by .+, the first of them will need you/);
  });

  test("once tries run out, names the app and its last answer", async () => {
    const app = await startApp(() => ({ status: 503 }));
    await addDestination(app.url, { name: "Store API", maxAttempts: 2 });
    await sendEvents(3);
    await deliverUntilSettled();
    const text = await overview();
    expect(text).toContain("3 events need you. Store API hasn’t accepted anything since");
    expect(text).toContain("Its last answer was 503 Service Unavailable.");

    await setAside(await failedIds());
    expect(await overview()).toContain("Store API isn’t answering. Nothing is waiting for it right now.");
  });

  test("events that need someone are the headline, without hiding a second app that is down", async () => {
    let status = 503;
    const store = await startApp(() => ({ status }));
    await addDestination(store.url, { name: "Store API", maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    status = 200;
    const warehouse = await startApp(() => ({ status: 500 }));
    await addDestination(warehouse.url, { name: "Warehouse" });
    await sendEvents(4);
    await deliverDue();

    const text = await overview();
    expect(text).toContain("3 events need you. Store API was down for");
    expect(text).toContain("Warehouse isn’t answering right now, and Relay is holding on to 4 events for it.");
    expect(text).toContain("Replay 3 events to Store API");
    expect((await openOutages()).map(({ destination }) => destination.name)).toEqual(["Store API", "Warehouse"]);

    // An app that is still down goes first as soon as it needs someone too.
    await db.destination.updateMany({ where: { name: "Warehouse" }, data: { maxAttempts: 2 } });
    await skipWaits();
    await deliverDue();
    expect((await openOutages()).map(({ destination }) => destination.name)).toEqual(["Warehouse", "Store API"]);
  });

  test("an outage is settled only when everything it caught has arrived", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    status = 200;
    const [oldest, ...rest] = await failedIds();
    await replay([oldest], "single", "test");
    await deliverDue();
    expect(await settledOutages(5)).toEqual([]);
    const [open] = await openOutages();
    expect(open).toMatchObject({ events: { total: 3, arrived: 1, needsYou: 2, waiting: 0 }, suggestedPreset: "quick" });
    expect(open.recoveredAt).not.toBeNull();
    expect(open.marks.map(({ state }) => state).sort()).toEqual(["needs_you", "needs_you", "recovered"]);

    await replay(rest, "selection", "test");
    await deliverDue();
    expect(await openOutages()).toEqual([]);
    expect(await settledOutages(5)).toMatchObject([{ events: { total: 3, arrived: 3, needsYou: 0, waiting: 0 } }]);
  });
});

describe("when Relay itself has stopped delivering", () => {
  const makeOverdue = () => db.$executeRaw`UPDATE delivery SET next_attempt_at = now() - interval '2 minutes'`;

  test("that is the headline, whatever else is going on", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvents(2);
    await makeOverdue();
    expect(await overview()).toContain("Deliveries have stopped. Relay is still recording every event, but nothing has gone out since");
  });

  test("a slow app with a backlog is not mistaken for it", async () => {
    const app = await startApp();
    await addDestination(app.url);
    await sendEvent();
    await deliverDue();
    await sendEvents(2);
    await makeOverdue();
    expect(await stalledSince()).toBeNull();
  });

  test("neither is a paused app", async () => {
    const app = await startApp();
    await addDestination(app.url, { pausedAt: new Date() });
    await sendEvents(2);
    await makeOverdue();
    expect(await stalledSince()).toBeNull();
  });
});

test("every event is counted in exactly one state", async () => {
  const picky = await startApp(({ body }) => ({ status: body.includes("refuse me") ? 422 : 200 }));
  await addDestination(picky.url, { subscriptions: ["stripe:payment_intent.*"] });
  const paused = await startApp();
  await addDestination(paused.url, { subscriptions: ["stripe:invoice.*"], pausedAt: new Date() });
  await sendEvents(4);
  await sendEvent({ description: "refuse me" });
  await sendEvent({ type: "invoice.paid" });
  await sendEvent({ type: "customer.created" });
  await deliverDue();
  const { total, byState, marks } = await getRegister("24h");
  expect(total).toBe(7);
  expect(byState).toEqual({ delivered: 4, needs_you: 1, held: 1, unrouted: 1 });
  expect(marks.map(({ state }) => state)).toEqual(["delivered", "delivered", "delivered", "delivered", "needs_you", "held", "unrouted"]);
});
