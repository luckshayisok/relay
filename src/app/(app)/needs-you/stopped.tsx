import Link from "next/link";
import { replayDeliveries, setDeliveriesAside } from "@/app/actions";
import { explain, resultLabel } from "@/lib/explain";
import { count, money } from "@/lib/format";
import type { SingleFailure } from "@/server/queries/attention";
import { ActButton } from "@/ui/button";
import { Time } from "@/ui/clock";
import { Sheet } from "@/ui/layout";
import { ResponseBody } from "@/ui/payload";
import { Mark } from "@/ui/state";

const MOST_LISTED = 6;

/**
 * Events that failed on their own, outside an outage. Ones that got the same answer
 * from the same app are one problem, so they are shown and handled together.
 */
export function Stopped({ failures }: { failures: SingleFailure[] }) {
  const groups = Map.groupBy(failures, ({ destination, attempts }) => `${destination.id} ${attempts[0] ? resultLabel(attempts[0]) : ""}`);
  return [...groups].map(([key, group]) => <Group key={key} failures={group} />);
}

function Group({ failures }: { failures: SingleFailure[] }) {
  const { destination, attempts: [last], stopReason } = failures[0];
  const app = destination.name;
  const { what, look } = last ? explain(last, app) : { what: "", look: "" };
  const ids = failures.map(({ id }) => id);
  const many = failures.length > 1;

  return (
    <Sheet>
      <article className="px-4 py-5 sm:px-6" aria-label={`${count(failures.length, "event")} stopped at ${app}`}>
        <h2 className="text-xl">
          {stopReason === "rejected" ? `${app} turned down ${count(failures.length, "event")}` : `${count(failures.length, "event")} didn’t reach ${app}`}
        </h2>
        <div className="mt-1 max-w-prose">
          <p className="text-soft">
            {stopReason === "out_of_tries" && "Every try failed. "}
            {last?.responseStatus && `It answered ${resultLabel(last)}. `}
            {what} {look}
          </p>
          {last?.responseBody && (
            <div className="mt-3">
              <ResponseBody body={last.responseBody} />
            </div>
          )}
        </div>

        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {failures.slice(0, MOST_LISTED).map(({ id, event }) => (
            <li key={id}>
              <Link href={`/events/${event.id}`} prefetch={false} className="flex flex-wrap items-baseline gap-x-5 gap-y-0.5 py-2 hover:bg-well">
                <span className="flex items-center gap-2.5">
                  <Mark state="needs_you" /> {event.type}
                </span>
                <span className="min-w-0 truncate text-sm text-soft">
                  {[event.customer, event.reference, money(event.amount, event.currency)].filter(Boolean).join(", ")}
                </span>
                <span className="ml-auto text-sm text-soft">
                  <Time at={event.receivedAt} />
                </span>
              </Link>
            </li>
          ))}
          {failures.length > MOST_LISTED && <li className="py-2 text-sm text-soft">and {failures.length - MOST_LISTED} more like these</li>}
        </ul>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
          <ActButton busyLabel="Replaying…" action={replayDeliveries.bind(null, ids)}>
            {many ? `Replay all ${failures.length}` : "Replay"}
          </ActButton>
          <ActButton busyLabel="Setting aside…" action={setDeliveriesAside.bind(null, ids)}>
            {many ? `Set all ${failures.length} aside` : "Set aside"}
          </ActButton>
          <p className="basis-72 grow text-sm text-soft">
            Replay once the cause is fixed. Set {many ? "them" : "it"} aside if {many ? "they don’t" : "it doesn’t"} have to arrive any more.
          </p>
        </div>
      </article>
    </Sheet>
  );
}
