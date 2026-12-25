import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { eventsHref, readPage, readParams, toFilter } from "@/app/(app)/events/filter";
import { Batch, type BatchResult } from "@/app/(app)/sandbox/batch";
import { describeSubscriptions } from "@/lib/describe-subscriptions";
import { duration, percent } from "@/lib/format";
import { layOutJson } from "@/lib/json";
import { makeSample } from "@/lib/samples";
import { jsonProblem, withNewIds } from "@/lib/send-sample";
import { startOfDay, when } from "@/lib/when";

describe("showing a payload", () => {
  const asText = (raw: string) => layOutJson(raw).map(({ depth, tokens }) => "  ".repeat(depth) + tokens.map(({ text }) => text).join(""));

  test("never changes a value, however long the number or odd the string", () => {
    const raw = String.raw`{"id":820982911946154508,"price":"10.00","rate":1.10,"note":"a {b}, [c]: \"d\" \\","tags":[],"meta":{},"ok":true,"gone":null}`;
    expect(asText(raw)).toEqual([
      "{",
      '  "id": 820982911946154508,',
      '  "price": "10.00",',
      '  "rate": 1.10,',
      String.raw`  "note": "a {b}, [c]: \"d\" \\",`,
      '  "tags": [],',
      '  "meta": {},',
      '  "ok": true,',
      '  "gone": null',
      "}",
    ]);
    // For comparison, this is what the obvious way would have shown.
    expect(JSON.stringify(JSON.parse(raw))).toContain("820982911946154500");
  });

  test("agrees with JSON.stringify where that is right", () => {
    for (const source of ["stripe", "shopify", "github"] as const) {
      const { body } = makeSample(source, source === "stripe" ? "charge.refunded" : source === "shopify" ? "orders/paid" : "push");
      expect(asText(JSON.stringify(body)).join("\n")).toBe(JSON.stringify(body, null, 2));
    }
  });
});

describe("what the sandbox says about a batch", () => {
  const read = (sent: BatchResult["sent"]) => renderToStaticMarkup(createElement(Batch, { result: { size: sent.length, sent, tookMs: 900 }, onGone() {} }));

  test("doesn't say how many are recorded before it has looked", () => {
    const html = read([{ ok: true, id: "evt_1", duplicate: false, ms: 80 }]);
    expect(html).toContain("Relay accepted 1 of 1");
    expect(html).toContain("Checking that all of them are recorded.");
    expect(html).not.toMatch(/are recorded so far|All of them are recorded/);
  });

  test("doesn't call refused ones recorded", () => {
    const html = read([{ ok: false, error: "Relay can’t save events right now.", ms: 80 }]);
    expect(html).toContain("Relay accepted 0 of 1");
    expect(html).toContain("1 was refused: Relay can’t save events right now.");
    expect(html).not.toContain("recorded");
  });
});

describe("times", () => {
  const at = "2026-12-22T20:44:08Z";

  test("are in the reader's own zone, and say which day they mean there", () => {
    const now = Date.parse("2026-12-23T02:00:00Z");
    expect(when(at, "clock", "Asia/Kolkata", now)).toBe("02:14:08");
    expect(when(at, "phrase", "Asia/Kolkata", now)).toBe("02:14 today");
    expect(when(at, "moment", "UTC", now)).toBe("Yesterday 20:44");
    expect(when(at, "exact", "Asia/Kolkata", now)).toBe("Today 02:14:08");
    expect(when(at, "phrase", "UTC", now + 5 * 86_400_000)).toBe("20:44 on 22 Dec");
    expect(when(at, "moment", "UTC", Date.parse("2027-02-01T00:00:00Z"))).toBe("22 Dec 2026 20:44");
  });

  test("a day starts at midnight, also when the clocks change on it", () => {
    expect(startOfDay("2026-12-23", "Asia/Kolkata").toISOString()).toBe("2026-12-22T18:30:00.000Z");
    expect(startOfDay("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDay("2026-03-09", "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(startOfDay("2026-11-01", "America/New_York").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(startOfDay("2026-11-02", "America/New_York").toISOString()).toBe("2026-11-02T05:00:00.000Z");
  });
});

describe("the event filter in the address", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");

  test("survives a round trip and ignores what it doesn't know", () => {
    const href = eventsHref({ q: "maya@example.com", state: "needs_you", range: "24h", page: 3 });
    const params = readParams(Object.fromEntries(new URL(href, "http://relay.test").searchParams));
    expect(params).toMatchObject({ q: "maya@example.com", state: "needs_you", range: "24h" });
    expect(readParams({ state: "constructor", range: "forever", from: "yesterday", q: ["a", "b"] })).toMatchObject({ state: "", range: "", from: "", q: "a" });
    expect(eventsHref({})).toBe("/events");
  });

  test("a date counts once its year is complete", () => {
    // The first three are what a date field says while someone types 2026.
    for (const day of ["0002-12-24", "0020-12-24", "0202-12-24", "2026-13-45", "2026-02-30", "2026", "20260-12-24"]) {
      expect(readParams({ from: day, to: day })).toMatchObject({ from: "", to: "" });
    }
    expect(readParams({ from: "2026-12-24", to: "2028-02-29" })).toMatchObject({ from: "2026-12-24", to: "2028-02-29" });
  });

  test("asks the database for nothing it can't answer", () => {
    expect(readParams({ q: "may\0a", destination: "\0" })).toMatchObject({ q: "maya", destination: "" });
    expect(["3", "0", "-3", "2.7", "abc", "1e309", "99999999999999999999", undefined].map((page) => readPage({ page }))).toEqual([3, 1, 1, 1, 1, 1, 1, 1]);
  });

  test("two dates include all of the last day", () => {
    const { from, to } = toFilter(readParams({ range: "dates", from: "2026-12-20", to: "2026-12-21" }), "Asia/Kolkata", now);
    expect(from?.toISOString()).toBe("2026-12-19T18:30:00.000Z");
    expect(to?.toISOString()).toBe("2026-12-21T18:29:59.999Z");
  });
});

describe("small sentences", () => {
  test("a share of tries is never rounded up to perfect", () => {
    expect([percent(1), percent(0.99999), percent(0.724), percent(0)]).toEqual(["100%", "99.9%", "72.4%", "0%"]);
  });

  test("lengths of time use one unit that fits", () => {
    expect([1, 89, 90, 21 * 60, 4 * 3600, 3 * 86_400].map(duration)).toEqual(["1 second", "89 seconds", "2 minutes", "21 minutes", "4 hours", "3 days"]);
  });

  test("what an app receives", () => {
    const label = (source: string) => source[0].toUpperCase() + source.slice(1);
    expect(describeSubscriptions(["*"], label)).toBe("Everything from every service");
    expect(describeSubscriptions(["stripe:*", "shopify:orders/*", "shopify:refunds/create", "relay:*"], label)).toBe(
      "Everything from Stripe, orders/* and refunds/create from Shopify and alerts from Relay itself",
    );
    expect(describeSubscriptions([], label)).toBe("Nothing new");
  });
});

describe("the sandbox", () => {
  test("points at the line where the JSON goes wrong", () => {
    expect(jsonProblem('{"a": 1}')).toBeNull();
    expect(jsonProblem('{\n  "a": 1\n  "b": 2\n}')).toBe("This isn’t valid JSON yet. Look near line 3.");
    expect(jsonProblem('{"a": ')).toMatch(/stops too early|line 1/);
    expect(jsonProblem("[1]")).toMatch(/has to be a JSON object/);
    expect(jsonProblem(" ")).toBe("Write some JSON first.");
  });

  test("sending twice makes a new event each time, with everything else as typed", () => {
    for (const source of ["stripe", "shopify", "github"] as const) {
      const { body, headers } = makeSample(source, source === "stripe" ? "payment_intent.succeeded" : source === "shopify" ? "orders/paid" : "push");
      const draft = { source, type: "any", body: JSON.stringify(body, null, 2), headers };
      const again = withNewIds(draft);
      expect(again).not.toEqual(draft);
      const changedLines = again.body.split("\n").filter((line, i) => line !== draft.body.split("\n")[i]);
      expect(changedLines).toHaveLength(source === "stripe" ? 1 : 0);
    }
  });
});
