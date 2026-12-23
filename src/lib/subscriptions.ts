/**
 * What a destination wants to receive, written as `source:type`.
 *
 *   *                          everything the providers send
 *   stripe:*                   everything from Stripe
 *   stripe:payment_intent.*    one family of types
 *   shopify:orders/create      exactly one type
 *   relay:*                    Relay's own alerts
 */
export const SUBSCRIPTION_PATTERN = /^(\*|[a-z0-9][a-z0-9-]*:(\*|[\w./-]+\*?))$/i;

/** Events Relay raises itself, such as "an event ran out of tries". */
export const RELAY_SOURCE = "relay";

export function wants(subscriptions: string[], source: string, type: string): boolean {
  return subscriptions.some((pattern) => {
    // Alerts have to be asked for by name, so an app that takes "everything"
    // doesn't start receiving messages about itself.
    if (pattern === "*") return source !== RELAY_SOURCE;

    const split = pattern.indexOf(":");
    if (pattern.slice(0, split) !== source) return false;

    const wanted = pattern.slice(split + 1);
    return wanted.endsWith("*") ? type.startsWith(wanted.slice(0, -1)) : type === wanted;
  });
}
