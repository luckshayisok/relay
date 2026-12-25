/** Every screen formats things the same way by going through here. */

const whole = new Intl.NumberFormat("en");

export const number = (value: number) => whole.format(value);

/** "1 event", "38 events". */
export const count = (value: number, noun: string, plural = `${noun}s`) =>
  `${number(value)} ${value === 1 ? noun : plural}`;

/** Never rounds up to 100%, because one failure in a thousand still matters. */
export function percent(share: number): string {
  if (share > 0.999 && share < 1) return "99.9%";
  const value = share * 100;
  return `${value.toFixed(value === Math.round(value) ? 0 : 1)}%`;
}

export function money(amount: string | null, currency: string | null): string | null {
  if (!amount || !currency) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

/** How long a request took: "84 ms", "2.4 s". */
export function millis(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** A length of time in the largest units that matter: "45 seconds", "21 minutes", "4 hours". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return count(s, "second");
  const minutes = Math.round(s / 60);
  if (minutes < 90) return count(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 48) return count(hours, "hour");
  return count(Math.round(hours / 24), "day");
}

/** The same, for tight spaces: "45s", "21m", "4h". */
export function shortDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return `${s}s`;
  const minutes = Math.round(s / 60);
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** An outage that is over, in words: "was down for 21 minutes". */
export const downtime = (from: Date, to: Date, onAndOff: boolean) =>
  `was ${onAndOff ? "up and down" : "down"} for ${duration((to.getTime() - from.getTime()) / 1000)}`;

/** "a", "a and b", "a, b and c". */
export function list(items: string[]): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
