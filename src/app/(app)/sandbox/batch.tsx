"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { count, millis, number } from "@/lib/format";
import type { Sent } from "@/lib/send-sample";
import { type EventState, STATE_LABEL } from "@/lib/states";
import type { Progress } from "@/server/queries/events";
import { Sheet } from "@/ui/layout";
import { Mark } from "@/ui/state";

export type BatchResult = { size: number; sent: Sent[]; /** Null while still sending. */ tookMs: number | null };

const UNFINISHED: EventState[] = ["sending", "retrying"];

/**
 * Accounts for every event in a batch: sent, accepted, recorded, and where each one is
 * now. `onGone` is called when someone, perhaps in another tab, starts the demo over.
 */
export function Batch({ result: { size, sent, tookMs }, onGone }: { result: BatchResult; onGone: () => void }) {
  const accepted = sent.filter((each) => each.ok);
  const refused = sent.filter((each) => !each.ok);
  const { states, apps, lookedUp } = useProgress(accepted.map(({ id }) => id), onGone);

  return (
    <Sheet>
      <div className="px-4 py-4 sm:px-5">
        <p className="text-lg">
          {tookMs === null
            ? `Sent ${number(sent.length)} of ${number(size)}…`
            : `Relay accepted ${number(accepted.length)} of ${number(size)} in ${millis(Math.round(tookMs))}.`}
        </p>
        {tookMs !== null && (
          <p className="text-sm text-soft">
            {accepted.length > 0 && onRecord(accepted.length, lookedUp, Object.keys(states).length)} The slowest answer took{" "}
            {millis(Math.max(0, ...sent.map(({ ms }) => ms)))}.
          </p>
        )}
        {refused.length > 0 && (
          <p className="mt-2 text-sm text-warning-text">
            {count(refused.length, "was", "were")} refused: {refused[0].error}
          </p>
        )}

        <ul className="mt-4 grid grid-cols-[repeat(20,minmax(0,1fr))]" aria-label="Each event in this batch">
          {accepted.map(({ id }) => {
            const state = states[id] ?? "sending";
            return (
              <li key={id} className="h-5">
                <Link
                  href={`/events/${id}`}
                  prefetch={false}
                  aria-label={STATE_LABEL[state]}
                  title={STATE_LABEL[state]}
                  className="flex h-full items-center justify-center"
                >
                  <Mark state={state} />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      <ul className="divide-y divide-rule border-t border-rule">
        {apps.map(({ name, arrived, needsYou, total }) => (
          <li key={name} className="flex flex-wrap items-baseline justify-between gap-x-6 px-4 py-2.5 sm:px-5">
            <span>{name}</span>
            <span className="text-sm text-soft tabular-nums">
              {number(arrived)} of {number(total)} arrived
              {total > arrived + needsYou && `, ${number(total - arrived - needsYou)} on their way`}
              {needsYou > 0 && ", "}
              {needsYou > 0 && (
                <Link href="/needs-you" className="text-warning-text underline underline-offset-4">
                  {count(needsYou, "needs", "need")} you
                </Link>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Goes by what is in the database. That Relay said yes to an event proves nothing here. */
function onRecord(accepted: number, lookedUp: number, found: number): string {
  if (lookedUp < accepted) return "Checking that all of them are recorded.";
  return found === accepted ? "All of them are recorded." : `Only ${number(found)} of them are recorded.`;
}

/** Asks where the events are, often until all of them have settled. */
function useProgress(ids: string[], onGone: () => void) {
  const [progress, setProgress] = useState<Progress & { lookedUp: number }>({ states: {}, apps: [], lookedUp: 0 });
  const started = ids.length > 0;
  const settled = started && ids.every((id) => progress.states[id] && !UNFINISHED.includes(progress.states[id]));

  const ask = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const response = await fetch("/api/progress", { method: "POST", body: JSON.stringify(ids), signal });
      if (!response.ok) return;
      const now: Progress = await response.json();
      // Events this new only disappear when the demo is started over.
      if (Object.keys(now.states).length < Object.keys(progress.states).length) onGone();
      else setProgress({ ...now, lookedUp: ids.length });
    } catch {
      // Leaving the page, or a hiccup. The next look will tell.
    }
  });

  useEffect(() => {
    if (!started) return;
    const leaving = new AbortController();
    // Settled events can still change, for example by a replay in another tab.
    const timer = setInterval(() => ask(leaving.signal), settled ? 5000 : 800);
    return () => {
      leaving.abort();
      clearInterval(timer);
    };
  }, [started, settled]);

  return progress;
}
