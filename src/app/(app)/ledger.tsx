import Link from "next/link";
import { number, percent } from "@/lib/format";
import type { EventState } from "@/lib/states";
import type { Register, Window } from "@/server/queries/overview";
import { Mark } from "@/ui/state";

/** The same events as the register, added up. The lines always sum to the total. */
export function Ledger({ register: { total, byState }, window }: { register: Register; window: Window }) {
  const sum = (...states: EventState[]) => states.reduce((all, state) => all + (byState[state] ?? 0), 0);

  const lines: { mark: EventState; filter: string; label: string; count: number; always?: boolean }[] = [
    { mark: "needs_you", filter: "needs_you", label: "Need you", count: sum("needs_you"), always: true },
    { mark: "retrying", filter: "moving", label: "On their way", count: sum("retrying", "sending"), always: true },
    { mark: "held", filter: "held", label: "Held for a paused app", count: sum("held") },
    { mark: "recovered", filter: "recovered", label: "Arrived after a retry", count: sum("recovered"), always: true },
    { mark: "delivered", filter: "delivered", label: "Arrived first time", count: sum("delivered"), always: true },
    { mark: "set_aside", filter: "set_aside", label: "Set aside by you", count: sum("set_aside") },
    { mark: "unrouted", filter: "unrouted", label: "No app wants them", count: sum("unrouted") },
  ];
  const expected = total - sum("unrouted");

  return (
    <div className="self-start max-lg:max-w-sm">
      <ul>
        {lines
          .filter((line) => line.always || line.count > 0)
          .map(({ mark, filter, label, count }) => (
            <li key={mark}>
              <Link
                href={`/events?state=${filter}&range=${window}`}
                className={`-mx-2 flex items-center gap-2.5 rounded-sm px-2 py-1.5 hover:bg-sheet ${count === 0 ? "text-soft" : ""}`}
              >
                <span className="flex w-3 justify-center">
                  <Mark state={mark} />
                </span>
                <span className="flex-1">{label}</span>
                <span className={`tabular-nums ${mark === "needs_you" && count > 0 ? "font-bold text-warning-text" : ""}`}>{number(count)}</span>
              </Link>
            </li>
          ))}
      </ul>
      <p className="mt-1.5 flex justify-between border-t border-ink pt-2">
        Received <span className="tabular-nums">{number(total)}</span>
      </p>
      {expected > 0 && (
        <p className="mt-1 text-sm text-soft">{percent(sum("recovered", "delivered") / expected)} have arrived everywhere they should.</p>
      )}
    </div>
  );
}
