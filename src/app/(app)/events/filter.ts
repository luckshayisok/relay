import { STATE_FILTERS, type StateFilter } from "@/lib/states";
import { isDay, startOfDay } from "@/lib/when";
import type { EventFilter } from "@/server/queries/events";

/**
 * The filter lives in the address, so a filtered list can be bookmarked or sent to
 * a colleague, and the back button works.
 */
export type FilterParams = {
  q: string;
  state: string;
  source: string;
  range: string;
  from: string;
  to: string;
  destination: string;
  outage: string;
};

export const RANGES = { "1h": "Last hour", "24h": "Last 24 hours", "7d": "Last 7 days", dates: "Between dates" } as const;
const RANGE_HOURS: Record<string, number> = { "1h": 1, "24h": 24, "7d": 168 };
const DAY_MS = 24 * 3600 * 1000;

type SearchParams = Record<string, string | string[] | undefined>;

/** One value, minus any null characters. Postgres refuses those. */
const read = (search: SearchParams, name: string) => String([search[name] ?? ""].flat()[0]).replaceAll("\0", "").slice(0, 200);

/** Anything unknown is ignored rather than refused: a broken link should still show events. */
export function readParams(search: SearchParams): FilterParams {
  const one = (name: string) => read(search, name);
  return {
    q: one("q"),
    state: Object.hasOwn(STATE_FILTERS, one("state")) ? one("state") : "",
    source: one("source"),
    range: Object.hasOwn(RANGES, one("range")) ? one("range") : "",
    from: isDay(one("from")) ? one("from") : "",
    to: isDay(one("to")) ? one("to") : "",
    destination: one("destination"),
    outage: one("outage"),
  };
}

/** Which page of the list. Whatever can't be one is the first. */
export function readPage(search: SearchParams): number {
  const page = Number(read(search, "page"));
  return Number.isInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1;
}

export function toFilter(params: FilterParams, timeZone: string, now: number): EventFilter {
  const hours = RANGE_HOURS[params.range];
  const dates = params.range === "dates";
  return {
    search: params.q.trim() || undefined,
    state: (params.state as StateFilter) || undefined,
    source: params.source || undefined,
    destinationId: params.destination || undefined,
    incidentId: params.outage || undefined,
    from: hours ? new Date(now - hours * 3600 * 1000) : dates && params.from ? startOfDay(params.from, timeZone) : undefined,
    // The last day counts in full.
    to: dates && params.to ? new Date(startOfDay(nextDay(params.to), timeZone).getTime() - 1) : undefined,
  };
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The address for these params, leaving out whatever isn't set. */
export function eventsHref(params: Partial<FilterParams> & { page?: number }): string {
  const { page, ...filter } = params;
  const search = new URLSearchParams(Object.entries(filter).filter(([, value]) => value));
  if (page && page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `/events?${query}` : "/events";
}
