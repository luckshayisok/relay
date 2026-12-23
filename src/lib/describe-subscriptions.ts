import { list } from "./format";
import { RELAY_SOURCE } from "./subscriptions";

/** "Everything from Stripe, and orders/* from Shopify". */
export function describeSubscriptions(subscriptions: string[], label: (source: string) => string): string {
  if (subscriptions.includes("*")) return "Everything from every service";
  const bySource = Map.groupBy(subscriptions, (pattern) => pattern.slice(0, pattern.indexOf(":")));
  const phrases = [...bySource].map(([source, patterns]) => {
    const types = patterns.map((pattern) => pattern.slice(source.length + 1));
    if (source === RELAY_SOURCE) return "alerts from Relay itself";
    return `${types.includes("*") ? "everything" : list(types)} from ${label(source)}`;
  });
  const sentence = list(phrases) || "nothing new";
  return sentence[0].toUpperCase() + sentence.slice(1);
}
