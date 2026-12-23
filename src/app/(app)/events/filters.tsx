"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { STATE_FILTERS } from "@/lib/states";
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
  const [search, setSearch] = useState(params.q);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchField = useRef<HTMLInputElement>(null);

  const change = (changes: Partial<FilterParams>) =>
    startLoading(() => router.replace(eventsHref({ ...params, q: search, ...changes }), { scroll: false }));

  function onSearch(q: string) {
    setSearch(q);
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
    return () => document.removeEventListener("keydown", onKey);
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
      <Select aria-label="Status" value={params.state} onChange={(event) => change({ state: event.target.value })}>
        <option value="">Any status</option>
        {Object.entries(STATE_FILTERS).map(([value, { label }]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      <Select aria-label="Source" value={params.source} onChange={(event) => change({ source: event.target.value })}>
        <option value="">Any source</option>
        {sources.map(({ value, label }) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      <Select aria-label="Destination" value={params.destination} onChange={(event) => change({ destination: event.target.value })}>
        <option value="">Any destination</option>
        {destinations.map(({ id, name }) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </Select>
      <Select aria-label="Arrived" value={params.range} onChange={(event) => change({ range: event.target.value, from: "", to: "" })}>
        <option value="">Any time</option>
        {Object.entries(RANGES).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </Select>
      {params.range === "dates" && (
        <span className="col-span-2 flex items-center gap-2 text-sm">
          <Input type="date" aria-label="From" value={params.from} max={params.to} onChange={(event) => change({ from: event.target.value })} className="flex-1" />
          to
          <Input type="date" aria-label="To" value={params.to} min={params.from} onChange={(event) => change({ to: event.target.value })} className="flex-1" />
        </span>
      )}
    </search>
  );
}
