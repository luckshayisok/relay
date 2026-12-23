import { afterEach, describe, expect, test, vi } from "vitest";
import { newId } from "@/lib/ids";
import {
  guaranteedCoverageSec, jitteredWait, judgeStatus, parseRetryAfter, presetThatCovers, RETRY_PRESETS, schedule,
} from "@/lib/retry";
import { SUBSCRIPTION_PATTERN, wants } from "@/lib/subscriptions";
import { isPublicAddress, urlProblem } from "@/server/outbound";
import { addDestination, currentDelivery, deliverDue, sendEvent, startApp } from "./support/helpers";

afterEach(() => vi.unstubAllEnvs());

describe("the retry schedule", () => {
  test("doubles until it reaches the longest allowed wait", () => {
    expect(schedule({ maxAttempts: 7, baseDelaySec: 10, maxDelaySec: 100 })).toEqual([10, 20, 40, 80, 100, 100]);
  });

  test("jitter stays between half and all of the wait", () => {
    const policy = { maxAttempts: 5, baseDelaySec: 60, maxDelaySec: 600 };
    expect(jitteredWait(1, policy, () => 0)).toBe(30);
    expect(jitteredWait(1, policy, () => 0.999999)).toBeCloseTo(60, 2);
    expect(jitteredWait(4, policy, () => 0)).toBe(240);
  });

  test("the presets last as long as the interface says they do", () => {
    expect(guaranteedCoverageSec(RETRY_PRESETS.quick)).toBeGreaterThanOrEqual(30);
    expect(guaranteedCoverageSec(RETRY_PRESETS.standard)).toBeGreaterThanOrEqual(4 * 3600);
    expect(guaranteedCoverageSec(RETRY_PRESETS.patient)).toBeGreaterThanOrEqual(48 * 3600);
  });

  test("suggests the gentlest preset that would have outlasted an outage", () => {
    expect(presetThatCovers(20)).toBe("quick");
    expect(presetThatCovers(20 * 60)).toBe("standard");
    expect(presetThatCovers(12 * 3600)).toBe("patient");
    expect(presetThatCovers(30 * 24 * 3600)).toBeNull();
  });

  test.each([
    [200, "delivered"], [204, "delivered"], [301, "stop"], [400, "stop"], [401, "retry"], [404, "retry"],
    [408, "retry"], [410, "stop"], [422, "stop"], [429, "retry"], [500, "retry"], [503, "retry"],
  ])("status %i means %s", (status, verdict) => expect(judgeStatus(status)).toBe(verdict));

  test("Retry-After is read as seconds or a date, and capped", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    expect(parseRetryAfter("120", now)).toBe(120);
    expect(parseRetryAfter("Tue, 01 Dec 2026 00:05:00 GMT", now)).toBe(300);
    expect(parseRetryAfter("99999999", now)).toBe(3600);
    for (const useless of [null, "", "soon", "-5", "0"]) expect(parseRetryAfter(useless, now)).toBeNull();
  });
});

describe("ids", () => {
  test("sort by the time they were made", () => {
    const at = Date.parse("2026-12-23T02:14:08Z");
    expect([newId("evt", at + 1), newId("evt", at)].sort()[0].slice(0, 14)).toBe(newId("evt", at).slice(0, 14));
  });

  test("are well formed even for a time that isn't a whole millisecond", () => {
    expect(newId("evt", 1_798_019_001_123.7)).toMatch(/^evt_[0-9a-hjkmnp-tv-z]{26}$/);
  });
});

describe("subscriptions", () => {
  test.each([
    [["*"], "stripe", "charge.refunded", true],
    [["stripe:*"], "stripe", "charge.refunded", true],
    [["stripe:*"], "shopify", "orders/create", false],
    [["stripe:charge.*"], "stripe", "charge.refunded", true],
    [["stripe:charge.*"], "stripe", "invoice.paid", false],
    [["shopify:orders/create"], "shopify", "orders/create", true],
    [["shopify:orders/create"], "shopify", "orders/created", false],
    [["*"], "relay", "relay.needs_attention", false],
    [["*", "relay:*"], "relay", "relay.needs_attention", true],
    [[], "stripe", "charge.refunded", false],
  ])("%j wants %s %s: %s", (patterns, source, type, expected) => expect(wants(patterns, source, type)).toBe(expected));

  test("the pattern check accepts what the matcher understands", () => {
    for (const good of ["*", "stripe:*", "shopify:orders/*", "github:pull_request.closed"]) expect(good).toMatch(SUBSCRIPTION_PATTERN);
    for (const bad of ["", "stripe", "stripe:", ":x", "stripe:*.x", "a b:*"]) expect(bad).not.toMatch(SUBSCRIPTION_PATTERN);
  });
});

describe("addresses Relay refuses to send to", () => {
  test.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "2002:7f00:1::", "not-an-ip",
  ])("%s", (address) => expect(isPublicAddress(address)).toBe(false));

  test.each(["8.8.8.8", "1.1.1.1", "172.15.0.1", "2606:4700:4700::1111"])("%s is fine", (address) =>
    expect(isPublicAddress(address)).toBe(true));

  test("are rejected when a destination is saved", () => {
    vi.stubEnv("ALLOW_PRIVATE_DESTINATIONS", "false");
    for (const bad of [
      "shop.example.com", "ftp://shop.example.com", "http://shop.example.com", "https://localhost/x", "https://127.0.0.1/x",
      "https://2130706433/x", "https://0x7f.1/x", "https://[::1]/x", "https://169.254.169.254/latest", "https://me:pw@shop.example.com",
    ]) {
      expect(urlProblem(bad), bad).toBeTruthy();
    }
    expect(urlProblem("https://shop.example.com/webhooks")).toBeNull();
  });

  test("are caught when a public-looking name points at a private address", async () => {
    const app = await startApp();
    // `localhost` stands in for a name whose DNS record says 127.0.0.1.
    const sneaky = await addDestination(app.url.replace("127.0.0.1", "localhost"));
    const direct = await addDestination(app.url);
    const { id } = await sendEvent();
    vi.stubEnv("ALLOW_PRIVATE_DESTINATIONS", "false");
    await deliverDue();

    expect(app.received).toHaveLength(0);
    for (const destination of [sneaky, direct]) {
      const delivery = await currentDelivery(id, destination.id);
      expect(delivery).toMatchObject({ status: "failed", stopReason: "blocked" });
      expect(delivery.attempts[0]).toMatchObject({ outcome: "blocked", errorCode: "BLOCKED_ADDRESS" });
    }
  });
});
