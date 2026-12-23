import type { Metadata } from "next";
import Link from "next/link";
import { count, number } from "@/lib/format";
import { db } from "@/server/db";
import { countEvents, listEvents, listSources } from "@/server/queries/events";
import { sourceLabel } from "@/server/sources";
import { viewerTimeZone } from "@/server/viewer";
import { ButtonLink } from "@/ui/button";
import { PageHeading } from "@/ui/layout";
import { EventTable } from "./event-table";
import { eventsHref, type FilterParams, readParams, toFilter } from "./filter";
import { Filters } from "./filters";

export const metadata: Metadata = { title: "Events" };

const PAGE_SIZE = 50;

export default async function Events({ searchParams }: PageProps<"/events">) {
  const search = await searchParams;
  const params = readParams(search);
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const filter = toFilter(params, await viewerTimeZone(), currentTime());

  const [events, { total, failed }, sources, destinations] = await Promise.all([
    listEvents(filter, { size: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    countEvents(filter),
    listSources(),
    db.destination.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const { outage, ...rest } = params;

  return (
    <>
      <PageHeading title="Events">
        <p className="text-soft tabular-nums">{count(total, "event")}</p>
      </PageHeading>

      <Filters params={params} sources={sources.map((value) => ({ value, label: sourceLabel(value) }))} destinations={destinations} />
      {outage && (
        <p className="mt-3 text-sm">
          Only events caught in one outage.{" "}
          <Link href={eventsHref(rest)} className="text-action underline underline-offset-4">
            Show all events
          </Link>
        </p>
      )}

      <div className="mt-4">
        {events.length === 0 ? (
          <NoEvents params={params} pastTheEnd={total > 0} />
        ) : (
          <EventTable
            // A different filter or page starts with nothing selected.
            key={eventsHref({ ...params, page })}
            rows={events.map((event) => ({ ...event, sourceLabel: sourceLabel(event.source) }))}
            total={total}
            failed={failed}
            filter={filter}
            destinations={destinations}
          />
        )}
      </div>

      {total > PAGE_SIZE && events.length > 0 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-4 text-sm">
          <p className="text-soft tabular-nums">
            {number((page - 1) * PAGE_SIZE + 1)} to {number((page - 1) * PAGE_SIZE + events.length)} of {number(total)}
          </p>
          <span className="flex gap-2">
            {page > 1 && <ButtonLink href={eventsHref({ ...params, page: page - 1 })}>Newer</ButtonLink>}
            {page * PAGE_SIZE < total && <ButtonLink href={eventsHref({ ...params, page: page + 1 })}>Older</ButtonLink>}
          </span>
        </nav>
      )}
    </>
  );
}

const currentTime = () => Date.now();

function NoEvents({ params, pastTheEnd }: { params: FilterParams; pastTheEnd: boolean }) {
  const filtered = Object.values(params).some(Boolean);
  const [title, body] = pastTheEnd
    ? ["There’s nothing on this page.", "The list got shorter since this link was made."]
    : params.state === "needs_you"
      ? ["Nothing needs you.", "Every event that matches has arrived, is on its way, or is being held."]
      : params.q
        ? [`Nothing matches “${params.q}”.`, "The search looks at event ids, types, customers and order numbers, not inside the payload."]
        : filtered
          ? ["No events match these filters.", "Try a longer time range or another status."]
          : ["No events yet.", "They show up here as soon as a service sends one."];
  return (
    <div className="border-t border-rule py-12">
      <h2 className="text-lg">{title}</h2>
      <p className="mt-1 max-w-prose text-soft">{body}</p>
      <ButtonLink href={pastTheEnd ? eventsHref(params) : filtered ? "/events" : "/sandbox"} className="mt-5">
        {pastTheEnd ? "Go to the first page" : filtered ? "Clear the filters" : "Send a made-up event"}
      </ButtonLink>
    </div>
  );
}
