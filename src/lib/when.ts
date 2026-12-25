/** Dates the way a person would write them: 24-hour, in the viewer's own time zone. */

export type WhenStyle =
  /** 02:14:08 */
  | "clock"
  /** 02:14 */
  | "minute"
  /** Today 02:14 */
  | "moment"
  /** Today 02:14:08 */
  | "exact"
  /** 02:14 today, for use inside a sentence */
  | "phrase";

const formatters = new Map<string, Intl.DateTimeFormat>();

function parts(at: number, timeZone: string): Record<string, number> {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 24 * 3600 * 1000;
const two = (value: number) => String(value).padStart(2, "0");

export function when(at: Date | string | number, style: WhenStyle, timeZone: string, now: number): string {
  const then = parts(new Date(at).getTime(), timeZone);
  const minute = `${two(then.hour)}:${two(then.minute)}`;
  if (style === "minute") return minute;
  if (style === "clock") return `${minute}:${two(then.second)}`;

  const today = parts(now, timeZone);
  const daysAgo = (Date.UTC(today.year, today.month - 1, today.day) - Date.UTC(then.year, then.month - 1, then.day)) / DAY;
  const date = `${then.day} ${MONTHS[then.month - 1]}${then.year === today.year ? "" : ` ${then.year}`}`;
  const day = daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : daysAgo === -1 ? "tomorrow" : null;

  if (style === "phrase") return day ? `${minute} ${day}` : `${minute} on ${date}`;
  const time = style === "exact" ? `${minute}:${two(then.second)}` : minute;
  return `${day ? day[0].toUpperCase() + day.slice(1) : date} ${time}`;
}

/** Midnight at the start of a day such as "2026-12-23" in the given zone. */
export function startOfDay(day: string, timeZone: string): Date {
  const utc = Date.parse(`${day}T00:00:00Z`);
  // The second look is for days when the clocks change.
  return new Date(utc - offsetAt(utc - offsetAt(utc, timeZone), timeZone));
}

function offsetAt(at: number, timeZone: string): number {
  const local = parts(at, timeZone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - Math.floor(at / 1000) * 1000;
}

/**
 * Whether this is a real day, such as "2026-12-23". Years before 2000 aren't meant:
 * a date field already says 0002 after the first digit of the year.
 */
export function isDay(text: string): boolean {
  const at = Date.parse(`${text}T00:00:00Z`);
  return at >= Date.UTC(2000, 0) && new Date(at).toISOString().slice(0, 10) === text;
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
