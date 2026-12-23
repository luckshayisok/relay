"use client";

import Link from "next/link";
import { useOptimistic } from "react";
import { setBehaviour } from "@/app/actions";
import { statusName } from "@/lib/explain";
import { useAct } from "@/ui/button";
import { Select } from "@/ui/field";

type Behaviour = { mode: "success" | "fail" | "slow"; status: number; delayMs: number };
export type SimulatedApp = { id: string; name: string; paused: boolean; timeoutMs: number; behaviour: Behaviour };

const MODES = [
  { mode: "success", label: "Accept" },
  { mode: "fail", label: "Fail" },
  { mode: "slow", label: "Be slow" },
] as const;
const STATUSES = [500, 502, 503, 429, 401, 404, 422];
const DELAYS = [2, 5, 12, 25];

export function Behaviours({ apps }: { apps: SimulatedApp[] }) {
  if (apps.length === 0) {
    return (
      <p>
        There are no simulated apps.{" "}
        <Link href="/destinations/new" className="text-action underline underline-offset-4">Add one</Link> to have something to break.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-rule border-y border-rule">
      {apps.map((app) => (
        <App key={app.id} app={app} />
      ))}
    </ul>
  );
}

function App({ app: { id, name, paused, timeoutMs, behaviour } }: { app: SimulatedApp }) {
  const { act } = useAct();
  // The switch moves at once and falls back if saving didn't work.
  const [shown, show] = useOptimistic(behaviour);
  const change = (changes: Partial<Behaviour>) => {
    const next = { ...shown, ...changes };
    act(async () => {
      show(next);
      return setBehaviour(id, next);
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="min-w-32 flex-1">
        {name}
        {paused && <span className="block text-sm text-soft">Paused, so nothing goes out to it</span>}
      </span>
      <fieldset className="flex rounded-md border border-control bg-sheet">
        <legend className="sr-only">What {name} does with events</legend>
        {MODES.map(({ mode, label }) => (
          <label
            key={mode}
            className="flex min-h-11 cursor-pointer items-center px-3 text-sm first-of-type:rounded-l-[3px] last-of-type:rounded-r-[3px] has-checked:bg-ink has-checked:text-sheet has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action sm:min-h-8.5"
          >
            <input type="radio" name={`mode-${id}`} value={mode} checked={shown.mode === mode} onChange={() => change({ mode })} className="sr-only" />
            {label}
          </label>
        ))}
      </fieldset>
      {shown.mode === "fail" && (
        <label className="flex basis-full items-center gap-2 text-sm text-soft">
          Answers every request with
          <Select value={shown.status} onChange={(event) => change({ status: Number(event.target.value) })}>
            {STATUSES.map((status) => (
              <option key={status} value={status}>{status} {statusName(status)}</option>
            ))}
          </Select>
        </label>
      )}
      {shown.mode === "slow" && (
        <label className="flex basis-full items-center gap-2 text-sm text-soft">
          Answers after
          <Select value={shown.delayMs} onChange={(event) => change({ delayMs: Number(event.target.value) })}>
            {[...new Set([...DELAYS.map((seconds) => seconds * 1000), shown.delayMs])].sort((a, b) => a - b).map((delay) => (
              <option key={delay} value={delay}>
                {delay / 1000} seconds{delay >= timeoutMs ? ", past its limit" : ""}
              </option>
            ))}
          </Select>
        </label>
      )}
    </li>
  );
}
