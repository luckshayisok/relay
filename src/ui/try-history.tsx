"use client";

import { type PointerEvent, useState } from "react";
import { count, number, percent } from "@/lib/format";
import type { HalfHour } from "@/server/queries/destinations";
import { Time } from "./clock";

/**
 * The last 24 hours of tries at one app. Each column is half an hour, and its red
 * part is the share that failed. It shows shares because an outage causes so many
 * tries that a normal hour would disappear next to it.
 */
export function TryHistory({ history, successRate }: { history: HalfHour[]; successRate?: number | null }) {
  const [at, setAt] = useState<number | null>(null);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setAt(Math.min(history.length - 1, Math.max(0, Math.floor(((event.clientX - left) / width) * history.length))));
  };

  const failed = history.reduce((sum, half) => sum + half.failed, 0);
  const all = history.reduce((sum, half) => sum + half.delivered, failed);
  const shown = at === null ? null : history[at];

  return (
    <figure>
      <div
        role="img"
        aria-label={`Last 24 hours: ${count(all, "try", "tries")}, ${number(failed)} failed.`}
        className="flex h-6 touch-pan-y items-stretch"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
      >
        {history.map((half, i) => {
          const tries = half.delivered + half.failed;
          return (
            <span key={i} className={`flex flex-1 flex-col justify-end px-[0.5px] ${i === at ? "bg-rule" : ""}`}>
              {half.failed > 0 && <span className="min-h-1 bg-warning" style={{ height: `${(half.failed / tries) * 100}%` }} />}
              {half.delivered > 0 && <span className="min-h-1 flex-1 bg-quiet" />}
              {tries === 0 && <span className="h-px bg-quiet" />}
            </span>
          );
        })}
      </div>
      <figcaption className="mt-1 text-xs text-soft">
        {shown ? (
          <>
            From <Time at={shown.from} as="minute" />:{" "}
            {shown.delivered + shown.failed === 0 ? "nothing sent" : `${number(shown.delivered)} accepted, ${number(shown.failed)} failed`}
          </>
        ) : (
          `Last 24 hours${successRate == null ? "" : `: ${percent(successRate)} of tries accepted`}`
        )}
      </figcaption>
    </figure>
  );
}
