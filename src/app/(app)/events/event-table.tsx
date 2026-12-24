"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { replaySelection, type Selection, sendSelectionTo } from "@/app/actions";
import { count, money, number } from "@/lib/format";
import type { EventFilter, EventRow } from "@/server/queries/events";
import { Button, useAct } from "@/ui/button";
import { Time } from "@/ui/clock";
import { Select } from "@/ui/field";
import { Sheet } from "@/ui/layout";
import { Mark, StateLabel } from "@/ui/state";

type Props = {
  rows: (EventRow & { sourceLabel: string })[];
  /** How many events the filter matches, and how many of their deliveries need replaying. */
  total: number;
  failed: number;
  filter: EventFilter;
  destinations: { id: string; name: string }[];
};

export function EventTable({ rows, total, failed, filter, destinations }: Props) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  /** True once someone has picked "all 312", not only the rows on this page. */
  const [everything, setEverything] = useState(false);

  const chosenRows = rows.filter(({ id }) => everything || chosen.has(id));
  const pageChosen = rows.length > 0 && chosenRows.length === rows.length;

  function choose(ids: string[], on: boolean) {
    const next = new Set(everything ? rows.map(({ id }) => id) : chosen);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setChosen(next);
    setEverything(false);
  }
  const clear = () => {
    setChosen(new Set());
    setEverything(false);
  };

  return (
    <>
      <Sheet>
        <table className="w-full table-fixed text-left">
          <thead className="border-b border-rule text-sm text-soft">
            <tr>
              <th scope="col" className="w-11 p-0">
                <Tick
                  label="Select every event on this page"
                  checked={pageChosen}
                  partly={chosenRows.length > 0 && !pageChosen}
                  onChange={(on) => choose(rows.map(({ id }) => id), on)}
                />
              </th>
              <Column className="md:w-auto">Event</Column>
              <Column className="hidden w-[24%] md:table-cell">For</Column>
              <Column className="hidden w-32 md:table-cell">Arrived</Column>
              <Column className="hidden w-[17%] lg:table-cell">Sent to</Column>
              <Column className="hidden w-20 text-right md:table-cell">Retries</Column>
              <Column className="hidden w-40 pl-6 md:table-cell">Status</Column>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {rows.map((row) => (
              <Row key={row.id} row={row} chosen={everything || chosen.has(row.id)} onChoose={(on) => choose([row.id], on)} />
            ))}
          </tbody>
        </table>
      </Sheet>

      {chosenRows.length > 0 && (
        <SelectionBar
          size={everything ? total : chosenRows.length}
          failed={everything ? failed : chosenRows.flatMap(({ deliveries }) => deliveries).filter(({ state }) => state === "needs_you").length}
          selection={everything ? { filter } : { eventIds: chosenRows.map(({ id }) => id) }}
          destinations={destinations}
          onClear={clear}
        >
          {pageChosen && !everything && total > rows.length && (
            <Button look="plain" onPress={() => setEverything(true)}>
              Select all {number(total)}
            </Button>
          )}
        </SelectionBar>
      )}
    </>
  );
}

const Column = ({ className = "", children }: { className?: string; children: ReactNode }) => (
  <th scope="col" className={`px-3 py-2.5 font-normal ${className}`}>{children}</th>
);

function Tick({ label, checked, partly = false, onChange }: { label: string; checked: boolean; partly?: boolean; onChange: (on: boolean) => void }) {
  return (
    // The whole cell can be pressed, not only the box.
    <label className="relative z-10 flex min-h-11 cursor-pointer items-center justify-center">
      <span className="sr-only">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        ref={(input) => {
          if (input) input.indeterminate = partly;
        }}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-action"
      />
    </label>
  );
}

function Row({ row, chosen, onChoose }: { row: Props["rows"][number]; chosen: boolean; onChoose: (on: boolean) => void }) {
  const who = row.customer ?? row.reference;
  const amount = money(row.amount, row.currency);
  const detail = [row.customer ? row.reference : null, amount].filter(Boolean).join(", ");
  const cell = "hidden px-3 py-2.5 align-top md:table-cell";

  return (
    <tr className={`relative ${chosen ? "bg-well" : "hover:bg-well"}`}>
      <td className="p-0 align-top">
        <Tick label={`Select ${row.type} for ${who ?? row.id}`} checked={chosen} onChange={onChoose} />
      </td>
      <td className="py-2.5 pr-4 pl-3 align-top">
        <Link
          href={`/events/${row.id}`}
          prefetch={false}
          title={row.type}
          className="line-clamp-2 [overflow-wrap:anywhere] after:absolute after:inset-0"
        >
          {row.type}
        </Link>
        <span className="block text-sm text-soft">
          {row.sourceLabel}
          <span className="md:hidden">
            , <Time at={row.receivedAt} />
          </span>
        </span>
        <span className="mt-1 block text-sm md:hidden">
          {who && <span className="block truncate">{who}</span>}
          <span className="mt-1 flex flex-wrap justify-between gap-x-4">
            <StateLabel state={row.state} />
            <span className="tabular-nums">{amount}</span>
          </span>
        </span>
      </td>
      <td className={cell}>
        <span className="block truncate" title={who ?? undefined}>{who}</span>
        <span className="block truncate text-sm text-soft tabular-nums">{detail}</span>
      </td>
      <td className={cell}>
        <Time at={row.receivedAt} />
      </td>
      <td className="hidden px-3 py-2.5 align-top text-sm leading-6 lg:table-cell">
        {row.deliveries.slice(0, 3).map(({ id, name, state }) => (
          <span key={id} className="flex items-center gap-2">
            <span className="flex w-3 justify-center"><Mark state={state} /></span>
            <span className="truncate">{name}</span>
          </span>
        ))}
        {row.deliveries.length > 3 && <span className="pl-5 text-soft">and {row.deliveries.length - 3} more</span>}
        {row.deliveries.length === 0 && <span className="text-soft">Nowhere</span>}
      </td>
      <td className={`${cell} text-right tabular-nums ${row.retries === 0 ? "text-soft" : ""}`}>{row.retries}</td>
      <td className={`${cell} pl-6`}>
        <StateLabel state={row.state} />
      </td>
    </tr>
  );
}

type BarProps = {
  size: number;
  failed: number;
  selection: Selection;
  destinations: Props["destinations"];
  onClear: () => void;
  children: ReactNode;
};

/** Stays in view while you scroll, because the row you ticked first may be far away. */
function SelectionBar({ size, failed, selection, destinations, onClear, children }: BarProps) {
  const { busy, act } = useAct();
  const [destination, setDestination] = useState("");

  return (
    <div
      role="region"
      aria-label="Selected events"
      className="sticky bottom-18 z-10 mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-ink bg-sheet px-4 py-2.5 md:bottom-4"
    >
      <p className="tabular-nums">{number(size)} selected</p>
      {children}
      <Button look="plain" onPress={onClear}>
        Clear
      </Button>
      <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full">
        <span className="flex gap-2 max-sm:w-full">
          <Select aria-label="Send the selected events to" value={destination} onChange={(event) => setDestination(event.target.value)} className="flex-1">
            <option value="">Send to…</option>
            {destinations.map(({ id, name }) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </Select>
          {destination && (
            <Button disabled={busy} onPress={() => act(() => sendSelectionTo(destination, selection), onClear)}>
              Send
            </Button>
          )}
        </span>
        <Button look="primary" disabled={busy || failed === 0} onPress={() => act(() => replaySelection(selection), onClear)} className="max-sm:w-full">
          {busy ? "Working…" : failed === 0 ? "None need replaying" : `Replay ${count(failed, "failed delivery", "failed deliveries")}`}
        </Button>
      </div>
    </div>
  );
}
