import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { Outage } from "@/app/(app)/needs-you/outage";
import NeedsYou from "@/app/(app)/needs-you/page";
import { Verdict } from "@/app/(app)/verdict";
import { RETRY_PRESETS } from "@/lib/retry";
import { type EventState, STATE_LABEL } from "@/lib/states";
import { db } from "@/server/db";
import { openOutages, pulse, settledOutages, singleFailures } from "@/server/queries/attention";
import { listDestinations } from "@/server/queries/destinations";
import { getEvent, listEvents } from "@/server/queries/events";
import { getRegister, stalledSince } from "@/server/queries/overview";
import { replay, sendToDestination, setAside } from "@/server/replay";
import { JourneyRecord } from "@/ui/journey";
import { Mark } from "@/ui/state";
import { addDestination, currentDelivery, deliverDue, deliverUntilSettled, letTimePass, sendEvent, sendEvents, skipWaits, startApp } from "./support/helpers";

/** The words on the screen, without the markup. */
const read = (element: ReactNode) =>
  renderToStaticMarkup(element).replace(/<\/(h1|h2|h3|p|a|button)>/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

/** The top of the overview as someone would read it, made from the same queries as the page. */
async function overview(): Promise<string> {
  const [{ needsYou }, register, outages, singles, stalled, destinations] = await Promise.all([
    pulse(), getRegister("24h"), openOutages(), singleFailures(), stalledSince(), listDestinations(),
  ]);
  return read(<Verdict {...{ needsYou, register, outages, singles, stalled, destinations }} during="24 hours" />);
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

  test("an event that went to one more app, or was sent again, still got through first time", async () => {
    const app = await startApp();
    const { id: asked } = await addDestination(app.url);
    const { id: added } = await addDestination(app.url, { subscriptions: [] });
    const [id] = await sendEvents(1);
    await deliverDue();
    await sendToDestination([id], added, "test");
    await replay([(await currentDelivery(id, asked)).id], "single", "test");
    await deliverDue();
    expect(app.received).toHaveLength(3);
    expect(await overview()).toContain("1 event arrived in the last 24 hours. It got through first time.");
    expect(await listEvents({}, { size: 1 })).toMatchObject([{ state: "delivered", retries: 0 }]);
  });

  test("a replay counts as a retry if what it replaced had failed", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    const { id: destinationId } = await addDestination(app.url, { maxAttempts: 2 });
    const [id] = await sendEvents(1);
    await deliverUntilSettled();
    expect(await listEvents({}, { size: 1 })).toMatchObject([{ state: "needs_you", retries: 1 }]);

    status = 200;
    // The second time it had already arrived, so that one adds nothing.
    for (let i = 0; i < 2; i++) {
      await replay([(await currentDelivery(id, destinationId)).id], "single", "test");
      await deliverDue();
      expect(await listEvents({}, { size: 1 })).toMatchObject([{ state: "recovered", retries: 2 }]);
    }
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
    expect(text).toContain("Store API isn’t accepting events. Relay is holding on to 3 events for it and keeps trying, so there’s nothing for you to do yet.");
    expect(text).toMatch(/If it isn’t back by .+, the first of these events will need you/);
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
    expect(await overview()).toContain("Store API isn’t accepting events. Nothing is waiting for it right now.");
  });

  test("doesn't call it an answer when nothing came back", async () => {
    const app = await startApp();
    await addDestination(app.url, { name: "Store API", maxAttempts: 1 });
    await app.stop();
    await sendEvents(3);
    await deliverDue();
    const [outage] = await openOutages();
    for (const text of [await overview(), read(<Outage outage={outage} />)]) {
      expect(text).toContain("Nothing is listening at Store API’s address.");
      expect(text).not.toContain("answer was");
    }
  });

  test("doesn't promise that more tries would have helped with events the app turned down", async () => {
    const app = await startApp(() => ({ status: 422, body: "unknown field: kind" }));
    await addDestination(app.url, { name: "Store API" });
    await sendEvents(3);
    await deliverDue();
    const [outage] = await openOutages();
    const text = read(<Outage outage={outage} />);
    expect(text).toContain("Relay stopped sending 3 events, because trying again would get the same answer.");
    expect(text).toContain("The response should say what it objected to. unknown field: kind");
    expect(text).not.toMatch(/ran out of tries|Give it longer/);
    // Nothing is waiting any more, so Relay has no reason to try again by itself.
    expect(text).toContain("Relay finds out whether it’s back with the next event for it. To find out right away, send it one event.");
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
    expect(text).toContain("Warehouse isn’t accepting anything right now, and Relay is holding on to 4 events for it.");
    expect(text).toContain("Replay 3 events to Store API");
    expect((await openOutages()).map(({ destination }) => destination.name)).toEqual(["Store API", "Warehouse"]);

    // An app that is still down goes first as soon as it needs someone too.
    await db.destination.updateMany({ where: { name: "Warehouse" }, data: { maxAttempts: 2 } });
    await skipWaits();
    await deliverDue();
    expect((await openOutages()).map(({ destination }) => destination.name)).toEqual(["Warehouse", "Store API"]);
  });

  test("an app that is down again isn't called back, and the replay has to wait", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { name: "Store API", maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    status = 200;
    await sendEvent();
    await deliverDue();
    // Long enough ago that failing again is a new outage and not the same one.
    await letTimePass("1 hour");
    await db.destination.updateMany({ data: { maxAttempts: 5 } });
    expect(await overview()).toContain("Replay 3 events to Store API");

    status = 503;
    await sendEvents(4);
    await deliverDue();
    const text = await overview();
    expect(text).toContain("It came back, but Relay had already run out of tries for these.");
    expect(text).toContain("Store API isn’t accepting anything right now, and Relay is holding on to 4 events for it. See what to do");
    expect(text).not.toContain("Replay");
    const [earlier] = await openOutages();
    expect(read(<Outage outage={earlier} />)).toMatch(/Get Store API working ?It came back at .+, but it has been failing again since .+\. ?See what’s wrong now/);
  });

  test("an app that goes up and down isn't said to have been down the whole time", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url, { name: "Store API", maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    expect(await listDestinations()).toMatchObject([{ health: "failing" }]);

    status = 200;
    await sendEvent();
    await deliverDue();
    status = 503;
    await sendEvents(3);
    await deliverDue();
    expect(await overview()).toContain("6 events need you. Store API has been failing on and off since");
    const [outage] = await openOutages();
    expect(read(<Outage outage={outage} />)).toMatch(/^Store API isn’t accepting events On and off since .+ so far\./);
    expect(await listDestinations()).toMatchObject([{ health: "on_and_off" }]);

    status = 200;
    await sendEvent();
    await deliverDue();
    expect(await overview()).toContain("6 events need you. Store API was up and down for");
    await replay(await failedIds(), "selection", "test");
    await deliverDue();
    expect(read(await NeedsYou())).toContain("Earlier outages, now over Store API was up and down for");
  });

  test("an event that was already on its way when the app broke doesn't count as on and off", async () => {
    const answers = [{ status: 503, delayMs: 500 }, { status: 200 }];
    const app = await startApp(() => answers.shift() ?? { status: 503 });
    await addDestination(app.url, { name: "Store API", maxAttempts: 1 });
    await sendEvent();
    const slowToFail = deliverDue();
    await vi.waitFor(() => expect(app.received).toHaveLength(1));
    await sendEvent();
    await deliverDue();
    await slowToFail;
    await sendEvents(2);
    await deliverDue();
    expect(await overview()).toContain("3 events need you. Store API hasn’t accepted anything since");
  });

  test("an outage isn't listed any more once its events were caught in a later one", async () => {
    let accept = 0;
    const app = await startApp(() => ({ status: accept-- > 0 ? 200 : 503 }));
    await addDestination(app.url);
    await sendEvents(3);
    await deliverDue();
    accept = 1;
    await sendEvent();
    await deliverDue();
    await letTimePass("1 hour");
    await skipWaits();
    await deliverDue();
    expect(await db.incident.count()).toBe(2);
    expect(await settledOutages(5)).toEqual([]);
    expect(await openOutages()).toMatchObject([{ recoveredAt: null, events: { total: 3 } }]);
  });

  test("names every app that is down, not just the first", async () => {
    for (const name of ["Store API", "Warehouse"]) await addDestination((await startApp(() => ({ status: 503 }))).url, { name });
    await sendEvents(3);
    await deliverDue();
    const text = await overview();
    expect(text).toMatch(/(Store API and Warehouse|Warehouse and Store API) aren’t accepting events\. Relay is holding on to the events for them/);
    expect(text).toMatch(/If they aren’t back by .+, the first of these events will need you/);
  });

  test("an event that failed at two apps is still one event", async () => {
    let status = 503;
    for (const name of ["Store API", "Warehouse"]) await addDestination((await startApp(() => ({ status }))).url, { name, maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    status = 200;
    await sendEvent();
    await deliverDue();
    expect(await overview()).toMatch(/^3 events need you\. .+ run out of tries for these\. (Store API|Warehouse) missed some of them too\./);
    expect(read(await NeedsYou())).toMatch(/^3 events need you/);
    // Six deliveries go out again, for three events.
    expect(await replay(await failedIds(), "selection", "test")).toEqual({ started: 3, skipped: 0 });
  });

  test("an event that failed on its own is described as what it is", async () => {
    const app = await startApp(() => ({ status: 503 }));
    await addDestination(app.url, { name: "Store API", maxAttempts: 2 });
    await sendEvent();
    await deliverUntilSettled();
    expect(await overview()).toContain("1 event needs you. Relay couldn’t get it to Store API, so it stopped trying and kept it for you.");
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

  test("outages that are over are listed newest first, not by how many people they affected", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    await addDestination(app.url);
    for (const customers of [["ana", "ben", "cho"], ["dev", "dev", "dev"]]) {
      status = 503;
      for (const name of customers) await sendEvent({ data: { object: { receipt_email: `${name}@example.com` } } });
      await deliverDue();
      status = 200;
      await deliverUntilSettled();
      await letTimePass("1 hour");
    }
    const [newest, oldest] = await settledOutages(5);
    expect(newest.customers).toEqual(["dev@example.com"]);
    expect(oldest.customers).toHaveLength(3);
  });

  test("a longer schedule isn't suggested to an app that already has it", async () => {
    const app = await startApp(() => ({ status: 503 }));
    await addDestination(app.url, { name: "Store API", ...RETRY_PRESETS.quick, maxAttempts: 1 });
    await sendEvents(3);
    await deliverDue();
    await letTimePass("20 minutes");
    const [before] = await openOutages();
    expect(read(<Outage outage={before} />)).toContain("Use the standard schedule");

    await db.destination.updateMany({ data: RETRY_PRESETS.standard });
    const [after] = await openOutages();
    expect(after.events.needsYou).toBe(3);
    expect(read(<Outage outage={after} />)).not.toContain("Give it longer next time");

    // Even that one runs out at some point.
    await letTimePass("1 day");
    const [longer] = await openOutages();
    expect(longer.suggestedPreset).toBe("patient");
  });
});

describe("the history of an event at one app", () => {
  const STATES = Object.keys(STATE_LABEL) as EventState[];

  /** The words, and the mark in front of each try. */
  async function history(eventId: string, destinationId: string) {
    const { journeys, receivedAt } = (await getEvent(eventId))!;
    const record = <JourneyRecord journey={journeys.find(({ destination }) => destination.id === destinationId)!} arrivedAt={receivedAt} />;
    const [, ...tries] = renderToStaticMarkup(record).split("<summary");
    const marks = tries.map((row) => STATES.find((state) => row.includes(renderToStaticMarkup(<Mark state={state} />))));
    return { words: read(record), marks };
  }

  test("is only a recovery if something had failed", async () => {
    let status = 503;
    const app = await startApp(() => ({ status }));
    const { id: destinationId } = await addDestination(app.url, { maxAttempts: 2 });
    const [id] = await sendEvents(1);
    await deliverUntilSettled();
    status = 200;
    await replay([(await currentDelivery(id, destinationId)).id], "single", "test");
    await deliverDue();
    const { words, marks } = await history(id, destinationId);
    expect(words).toMatch(/Recovered.*Sent when it arrived.*Replayed/);
    expect(marks).toEqual(["retrying", "needs_you", "recovered"]);
  });

  test("says that someone sent it there, if it wasn't meant for that app", async () => {
    const app = await startApp();
    await addDestination(app.url);
    const { id: added } = await addDestination(app.url, { subscriptions: [] });
    const [id] = await sendEvents(1);
    await sendToDestination([id], added, "test");
    await deliverDue();
    const { words, marks } = await history(id, added);
    expect(words).toMatch(/Delivered.*Sent by hand/);
    expect(marks).toEqual(["delivered"]);

    await replay([(await currentDelivery(id, added)).id], "single", "test");
    await deliverDue();
    const again = await history(id, added);
    expect(again.words).toMatch(/Delivered.*Sent by hand.*Replayed/);
    expect(again.marks).toEqual(["delivered", "delivered"]);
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
