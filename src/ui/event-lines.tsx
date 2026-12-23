import Link from "next/link";
import { money } from "@/lib/format";
import { STATE_LABEL } from "@/lib/states";
import type { EventRow } from "@/server/queries/events";
import { Time } from "./clock";
import { Mark } from "./state";

/** A short list of events, for places where the full table would be too much. */
export function EventLines({ events }: { events: EventRow[] }) {
  return (
    <ul className="divide-y divide-rule">
      {events.map((event) => (
        <li key={event.id}>
          <Link href={`/events/${event.id}`} prefetch={false} className="flex items-start gap-3 px-4 py-2.5 hover:bg-well">
            <span className="flex h-6 w-3 shrink-0 items-center justify-center">
              <Mark state={event.state} />
              <span className="sr-only">{STATE_LABEL[event.state]}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{event.type}</span>
              <span className="flex justify-between gap-3 text-sm text-soft">
                <span className="truncate">{event.customer ?? event.reference}</span>
                <span className="tabular-nums">{money(event.amount, event.currency)}</span>
              </span>
            </span>
            <span className="text-sm leading-6 text-soft">
              <Time at={event.receivedAt} as="minute" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
