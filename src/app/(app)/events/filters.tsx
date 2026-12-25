"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { STATE_FILTERS } from "@/lib/states";
import { isDay } from "@/lib/when";
import { Input, Select } from "@/ui/field";
import { eventsHref, type FilterParams, RANGES } from "./filter";

type Props = {
  params: FilterParams;
  sources: { value: string; label: string }[];
  destinations: { id: string; name: string }[];
};

export function Filters({ params, sources, destinations }: Props) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  // What was chosen, until the page for it is here. Without this a menu would jump back
  // to its old value in between, and of two quick choices only the second would count.
  const [shown, show] = useOptimistic(params);
  // What was typed into the search since the list was last asked for.
  const [typed, setTyped] = useState<string | null>(null);
  const search = typed ?? shown.q;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchField = useRef<HTMLInputElement>(null);

  function change(changes: Partial<FilterParams>) {
    clearTimeout(timer.current);
    const next = { ...shown, q: search, ...changes };
    setTyped(null);
    startLoading(() => {
      show(next);
      router.replace(eventsHref(next), { scroll: false });
    });
  }

  function onSearch(q: string) {
    setTyped(q);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => change({ q }), 250);
  }

  // "/" jumps to the search, as in most tools with a long list.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || (event.target as HTMLElement).matches("input, textarea, select")) return;
      event.preventDefault();
      searchField.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(timer.current);
    };
  }, []);

  return (
    <search className={`grid grid-cols-2 gap-2 sm:flex sm:flex-wrap ${loading ? "opacity-70" : ""}`}>
      <label className="relative col-span-2 sm:min-w-72 sm:flex-1">
        <span className="sr-only">Search events</span>
        <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-soft" />
        <Input
          ref={searchField}
          type="search"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Event id, type, customer or order"
          className="w-full pl-9"
        />
      </label>
      <Select aria-label="Status" value={shown.state} onChange={(event) => change({ state: event.target.value })}>
        <option value="">Any status</option>
        {Object.entries(STATE_FILTERS).map(([value, { label }]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      <Select aria-label="Source" value={shown.source} onChange={(event) => change({ source: event.target.value })}>
        <option value="">Any source</option>
        {sources.map(({ value, label }) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      <Select aria-label="Destination" value={shown.destination} onChange={(event) => change({ destination: event.target.value })}>
        <option value="">Any destination</option>
        {destinations.map(({ id, name }) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </Select>
      <Select aria-label="Arrived" value={shown.range} onChange={(event) => change({ range: event.target.value, from: "", to: "" })}>
        <option value="">Any time</option>
        {Object.entries(RANGES).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      {shown.range === "dates" && (
        <span className="col-span-2 flex items-center gap-2 text-sm">
          <DayField label="From" value={shown.from} max={shown.to} onPick={(from) => change({ from })} />
          to
          <DayField label="To" value={shown.to} min={shown.from} onPick={(to) => change({ to })} />
        </span>
      )}
    </search>
  );
}

type DayFieldProps = { label: string; value: string; min?: string; max?: string; onPick: (day: string) => void };

/**
 * On the way to 2026 a date field says 0002, 0020 and 0202. Each is a complete date
 * to the browser, so the list waits for one that makes sense.
 */
function DayField({ label, value, onPick, ...limits }: DayFieldProps) {
  const [unfinished, setUnfinished] = useState<string | null>(null);
  return (
    <Input
      {...limits}
      type="date"
      aria-label={label}
      value={unfinished ?? value}
      onChange={({ target }) => {
        const finished = target.value === "" || isDay(target.value);
        setUnfinished(finished ? null : target.value);
        if (finished) onPick(target.value);
      }}
      // Whoever leaves it unfinished sees again what the list goes by.
      onBlur={() => setUnfinished(null)}
      className="flex-1"
    />
  );
}
