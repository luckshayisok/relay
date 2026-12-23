"use client";

import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";
import { duration } from "@/lib/format";
import { when, type WhenStyle } from "@/lib/when";

/**
 * What time it is and where the viewer is.
 *
 * The server draws the page first and doesn't know either, so it uses its own time
 * and the zone saved in a cookie. The browser takes over once the page has loaded.
 */
const ClockContext = createContext({ timeZone: "UTC", serverNow: 0 });

export function Clock({ timeZone, now, children }: { timeZone: string; now: number; children: ReactNode }) {
  const viewerZone = useSyncExternalStore(
    neverChanges,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => timeZone,
  );
  useEffect(() => {
    // Read by src/server/viewer.ts.
    document.cookie = `tz=${encodeURIComponent(viewerZone)}; path=/; max-age=31536000; samesite=lax`;
  }, [viewerZone]);
  return <ClockContext value={{ timeZone: viewerZone, serverNow: now }}>{children}</ClockContext>;
}

const neverChanges = () => () => {};

/** One timer for the whole page, however many clocks are on it. */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function everySecond(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((tell) => tell()), 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** The time, updated once per `step`. */
function useNow(step: number): number {
  const { serverNow } = useContext(ClockContext);
  const round = (time: number) => Math.floor(time / step) * step;
  return useSyncExternalStore(everySecond, () => round(Date.now()), () => round(serverNow));
}

type At = Date | string;

export function Time({ at, as = "moment" }: { at: At; as?: WhenStyle }) {
  const { timeZone } = useContext(ClockContext);
  const now = useNow(60_000);
  const iso = new Date(at).toISOString();
  return (
    <time dateTime={iso} title={iso} className="whitespace-nowrap tabular-nums">
      {when(at, as, timeZone, now)}
    </time>
  );
}

/** "in 12 seconds", counting down. */
export function Until({ at }: { at: At }) {
  const seconds = (new Date(at).getTime() - useNow(1000)) / 1000;
  return <span className="whitespace-nowrap tabular-nums">{seconds < 1 ? "any moment now" : `in ${duration(seconds)}`}</span>;
}

/** "12 seconds ago", or how long something has been going on with `bare`. */
export function Since({ at, bare = false }: { at: At; bare?: boolean }) {
  const seconds = (useNow(1000) - new Date(at).getTime()) / 1000;
  const text = duration(seconds);
  return <span className="whitespace-nowrap tabular-nums">{bare ? text : seconds < 2 ? "just now" : `${text} ago`}</span>;
}
