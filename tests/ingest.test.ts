import { afterEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/ingest/[source]/route";
import { db } from "@/server/db";
import { MAX_BODY_BYTES } from "@/server/ingest";
import { PROVIDERS } from "@/server/sources";
import { addDestination, stripeEvent } from "./support/helpers";

const APP = "http://127.0.0.1:9/never-called";

function post(source: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) {
  const request = new Request(`http://relay.test/ingest/${source}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
  return POST(request, { params: Promise.resolve({ source }) });
}

afterEach(() => vi.unstubAllEnvs());

describe("accepting an event", () => {
  test("saves it with one delivery for every destination that wants it", async () => {
    const everything = await addDestination(APP);
    const payments = await addDestination(APP, { subscriptions: ["stripe:payment_intent.*"] });
    await addDestination(APP, { subscriptions: ["shopify:*"] });

    const response = await post("stripe", JSON.stringify(stripeEvent()));
    expect(response.status).toBe(200);
    const { id, deliveries } = await response.json();
    expect(deliveries).toBe(2);

    const event = await db.event.findUniqueOrThrow({ where: { id }, include: { deliveries: true } });
    expect(event).toMatchObject({ source: "stripe", type: "payment_intent.succeeded", customer: "maya.iyer@example.com", amount: "129.00" });
    expect(event.deliveries.map((d) => d.destinationId).sort()).toEqual([everything.id, payments.id].sort());
  });

  test("keeps the body exactly as it was sent", async () => {
    const body = '{ "id":"evt_1",\n\t"type": "x",  "name":"Zofia Dvořák 🍵", "price": 10.00, "esc":"\\u00e9" }';
    const { id } = await (await post("stripe", body)).json();
    expect((await db.event.findUniqueOrThrow({ where: { id } })).body).toBe(body);
  });

  test("keeps an event that no destination wants", async () => {
    const response = await post("github", "{}", { "x-github-event": "ping", "x-github-delivery": "d-1" });
    expect(await response.json()).toMatchObject({ received: true, deliveries: 0 });
    expect(await db.event.count()).toBe(1);
  });

  test("still owes the event to a paused destination", async () => {
    await addDestination(APP, { pausedAt: new Date() });
    await post("stripe", JSON.stringify(stripeEvent()));
    expect(await db.delivery.count({ where: { status: "pending" } })).toBe(1);
  });

  test("works for a service with any name, even one JavaScript uses itself", async () => {
    expect((await post("constructor", "{}")).status).toBe(200);
    expect(await db.event.findFirstOrThrow()).toMatchObject({ source: "constructor", type: "unknown" });
  });

  test("isn't thrown off by null characters or odd shapes in the body", async () => {
    const odd = '{"id":"evt_odd","type":"a\\u0000b","data":{"object":{"receipt_email":"x\\u0000@example.com","amount":"lots"}}}';
    expect((await post("stripe", odd)).status).toBe(200);
    expect((await post("stripe", '{"id":7,"type":[],"data":null}')).status).toBe(200);
    expect(await db.event.count()).toBe(2);
  });
});

describe("when the database fails halfway", () => {
  test("nothing is saved and the provider is told to send it again", async () => {
    await addDestination(APP);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.$executeRawUnsafe(`
      CREATE FUNCTION fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$ LANGUAGE plpgsql;
      `);
    await db.$executeRawUnsafe(`CREATE TRIGGER fail BEFORE INSERT ON delivery EXECUTE FUNCTION fail()`);
    try {
      const response = await post("stripe", JSON.stringify(stripeEvent()));
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("5");
      expect(await db.event.count()).toBe(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER fail ON delivery`);
    }
  });
});

describe("the same event twice", () => {
  test("is recorded once and delivered once", async () => {
    await addDestination(APP);
    const body = JSON.stringify(stripeEvent());
    const first = await (await post("stripe", body)).json();
    const second = await (await post("stripe", body)).json();

    expect(second).toMatchObject({ id: first.id, duplicate: true, deliveries: 0 });
    expect(await db.delivery.count()).toBe(1);
    expect((await db.event.findFirstOrThrow()).duplicates).toBe(1);
  });

  test("is still recorded once when 20 copies arrive together", async () => {
    await addDestination(APP);
    const body = JSON.stringify(stripeEvent());
    const answers = await Promise.all(Array.from({ length: 20 }, async () => (await post("stripe", body)).json()));

    expect(answers.filter((answer) => !answer.duplicate)).toHaveLength(1);
    expect(await db.event.count()).toBe(1);
    expect(await db.delivery.count()).toBe(1);
  });

  test("two events without an id are never mistaken for each other", async () => {
    await post("invoicing-tool", '{"id": 42, "type": "paid"}');
    await post("invoicing-tool", '{"id": 42, "type": "paid"}');
    expect(await db.event.count()).toBe(2);
  });

  test("other services can say so with a header", async () => {
    await post("invoicing-tool", "{}", { "idempotency-key": "a-1" });
    await post("invoicing-tool", "{}", { "idempotency-key": "a-1" });
    expect(await db.event.count()).toBe(1);
  });
});

describe("turning a request away", () => {
  test.each([
    ["broken JSON", "stripe", '{"id": ', 400],
    ["something that isn't an object", "stripe", "[1, 2]", 400],
    ["an empty body", "stripe", "", 400],
    ["text that isn't UTF-8", "stripe", new Uint8Array([0x7b, 0xff, 0x7d]), 400],
    ["a source name with odd characters", "Str%20ipe", "{}", 404],
    ["a source pretending to be Relay", "relay", "{}", 404],
    ["a body over the limit", "stripe", `{"a":"${"x".repeat(MAX_BODY_BYTES)}"}`, 413],
  ])("%s", async (_name, source, body, status) => {
    const response = await post(source, body);
    expect(response.status).toBe(status);
    expect((await response.json()).error).toBeTruthy();
    expect(await db.event.count()).toBe(0);
  });

  test("GitHub's form-encoded webhooks, with advice on the setting to change", async () => {
    const response = await post("github", "payload=%7B%7D", { "content-type": "application/x-www-form-urlencoded" });
    expect(response.status).toBe(415);
    expect((await response.json()).error).toContain("application/json");
  });

  test.each(Object.keys(PROVIDERS))("a %s event with a wrong signature, once a secret is set", async (source) => {
    const provider = PROVIDERS[source];
    vi.stubEnv(provider.secretName, "whsec_correct");
    const body = JSON.stringify(stripeEvent());

    expect((await post(source, body)).status).toBe(401);
    expect((await post(source, body, provider.sign("whsec_wrong", body))).status).toBe(401);
    expect((await post(source, `${body} `, provider.sign("whsec_correct", body))).status).toBe(401);
    expect(await db.event.count()).toBe(0);

    expect((await post(source, body, provider.sign("whsec_correct", body))).status).toBe(200);
  });
});
