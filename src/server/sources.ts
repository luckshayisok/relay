import { createHmac, timingSafeEqual } from "node:crypto";
import { RELAY_SOURCE } from "@/lib/subscriptions";
import type { Env } from "./env";

export type JsonObject = Record<string, unknown>;

type Identity = {
  /** Null when the provider didn't give the event an id we can trust. */
  sourceEventId: string | null;
  type: string;
};

type Provider = {
  label: string;
  /** Headers the receiving app may need. Passed on unchanged. */
  forward: string[];
  secretName: keyof Pick<Env, "STRIPE_WEBHOOK_SECRET" | "SHOPIFY_WEBHOOK_SECRET" | "GITHUB_WEBHOOK_SECRET">;
  identify(headers: Headers, body: JsonObject): Identity;
  isSignedBy(secret: string, rawBody: string, headers: Headers): boolean;
  sign(secret: string, rawBody: string): Record<string, string>;
};

/**
 * A non-empty string, minus any null characters. JSON may contain them (as \u0000)
 * but Postgres text columns can't, and one odd label shouldn't cost us the event.
 */
export function text(value: unknown): string | null {
  return typeof value === "string" ? value.replaceAll("\0", "") || null : null;
}

const hmac = (secret: string, content: string, encoding: "hex" | "base64") =>
  createHmac("sha256", secret).update(content, "utf8").digest(encoding);

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const STRIPE_TOLERANCE_SEC = 300;

export const PROVIDERS: Record<string, Provider> = {
  stripe: {
    label: "Stripe",
    forward: ["stripe-signature"],
    secretName: "STRIPE_WEBHOOK_SECRET",
    identify(_headers, body) {
      const id = text(body.id);
      return {
        // Only event ids. A payload with some other object's id at the top would
        // make two different events look like one.
        sourceEventId: id?.startsWith("evt_") ? id : null,
        type: text(body.type) ?? "unknown",
      };
    },
    isSignedBy(secret, rawBody, headers) {
      const parts = (headers.get("stripe-signature") ?? "").split(",").map((part) => part.split("=", 2));
      const timestamp = parts.find(([key]) => key === "t")?.[1];
      if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > STRIPE_TOLERANCE_SEC) return false;
      const expected = hmac(secret, `${timestamp}.${rawBody}`, "hex");
      return parts.some(([key, value]) => key === "v1" && sameSecret(value ?? "", expected));
    },
    sign(secret, rawBody) {
      const timestamp = Math.floor(Date.now() / 1000);
      return { "stripe-signature": `t=${timestamp},v1=${hmac(secret, `${timestamp}.${rawBody}`, "hex")}` };
    },
  },

  shopify: {
    label: "Shopify",
    forward: [
      "x-shopify-topic",
      "x-shopify-hmac-sha256",
      "x-shopify-shop-domain",
      "x-shopify-api-version",
      "x-shopify-webhook-id",
      "x-shopify-event-id",
      "x-shopify-triggered-at",
    ],
    secretName: "SHOPIFY_WEBHOOK_SECRET",
    identify(headers) {
      return {
        // Stays the same across Shopify's own retries. X-Shopify-Event-Id doesn't
        // work here: one order can cause several events that share it.
        sourceEventId: headers.get("x-shopify-webhook-id"),
        type: headers.get("x-shopify-topic") ?? "unknown",
      };
    },
    isSignedBy: (secret, rawBody, headers) =>
      sameSecret(headers.get("x-shopify-hmac-sha256") ?? "", hmac(secret, rawBody, "base64")),
    sign: (secret, rawBody) => ({ "x-shopify-hmac-sha256": hmac(secret, rawBody, "base64") }),
  },

  github: {
    label: "GitHub",
    forward: [
      "x-github-event",
      "x-github-delivery",
      "x-github-hook-id",
      "x-github-hook-installation-target-type",
      "x-github-hook-installation-target-id",
      "x-hub-signature-256",
    ],
    secretName: "GITHUB_WEBHOOK_SECRET",
    identify(headers, body) {
      const event = headers.get("x-github-event") ?? "unknown";
      const action = text(body.action);
      return {
        sourceEventId: headers.get("x-github-delivery"),
        type: action ? `${event}.${action}` : event,
      };
    },
    isSignedBy: (secret, rawBody, headers) =>
      sameSecret(headers.get("x-hub-signature-256") ?? "", `sha256=${hmac(secret, rawBody, "hex")}`),
    sign: (secret, rawBody) => ({ "x-hub-signature-256": `sha256=${hmac(secret, rawBody, "hex")}` }),
  },
};

/** Own names only. `PROVIDERS["constructor"]` would find something every object inherits. */
export const providerOf = (source: string): Provider | undefined =>
  Object.hasOwn(PROVIDERS, source) ? PROVIDERS[source] : undefined;

/**
 * Any other service. It works without setup, but Relay only treats two events as
 * the same if the sender says so in a header. An `id` in the body might belong to
 * the order rather than the event, and guessing wrong would lose an event.
 */
export function identifyUnknownSource(headers: Headers, body: JsonObject): Identity {
  return {
    sourceEventId: headers.get("webhook-id") ?? headers.get("idempotency-key") ?? headers.get("x-event-id"),
    type: headers.get("x-event-type") ?? text(body.type) ?? text(body.event) ?? "unknown",
  };
}

export const SOURCE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function sourceLabel(source: string): string {
  if (source === RELAY_SOURCE) return "Relay";
  return providerOf(source)?.label ?? source;
}
