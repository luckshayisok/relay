import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, type ReactNode } from "react";
import { replayDeliveries } from "@/app/actions";
import { count, money } from "@/lib/format";
import { RELAY_SOURCE } from "@/lib/subscriptions";
import { db } from "@/server/db";
import { getEvent } from "@/server/queries/events";
import { sourceLabel } from "@/server/sources";
import { ActButton } from "@/ui/button";
import { Time } from "@/ui/clock";
import { CopyButton } from "@/ui/copy";
import { JourneyRecord } from "@/ui/journey";
import { SectionHeading, Sheet } from "@/ui/layout";
import { HeaderList, Payload } from "@/ui/payload";
import { eventsHref } from "../filter";
import { SendTo } from "./send-to";

const findEvent = cache(getEvent);

export async function generateMetadata({ params }: PageProps<"/events/[id]">): Promise<Metadata> {
  const event = await findEvent((await params).id);
  return { title: event?.type ?? "Event not found" };
}

export default async function EventPage({ params }: PageProps<"/events/[id]">) {
  const event = await findEvent((await params).id);
  if (!event) notFound();

  const source = sourceLabel(event.source);
  const amount = money(event.amount, event.currency);
  const failed = event.journeys.filter(({ state }) => state === "needs_you").map(({ current }) => current.id);
  const destinations = await db.destination.findMany({
    where: { id: { notIn: event.journeys.map(({ destination }) => destination.id) } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  return (
    <>
      <Link href="/events" className="mt-6 inline-flex items-center gap-1.5 text-sm text-action underline-offset-4 hover:underline">
        <ArrowLeft size={15} aria-hidden /> Events
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 pt-3 pb-7">
        <div className="min-w-0">
          <h1 className="text-xl [overflow-wrap:anywhere]">{event.type}</h1>
          <p className="mt-1 text-lg text-soft">
            {amount && `${amount} `}
            {event.customer && (
              <>
                {amount ? "from " : ""}
                <SearchLink text={event.customer} />{" "}
              </>
            )}
            {event.reference && (
              <>
                {event.customer ? "for " : ""}
                <SearchLink text={event.reference} />
              </>
            )}
          </p>
        </div>
        {failed.length > 1 && (
          <ActButton look="primary" busyLabel="Replaying…" action={replayDeliveries.bind(null, failed)}>
            Replay to {count(failed.length, "app")}
          </ActButton>
        )}
      </header>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-label="Where it went">
          <SectionHeading title="Where it went" />
          <Sheet className="divide-y divide-rule">
            {event.journeys.map((journey) => (
              <JourneyRecord key={journey.destination.id} journey={journey} arrivedAt={event.receivedAt} />
            ))}
            {event.journeys.length === 0 && (
              <p className="px-5 py-5">
                Nowhere. No destination asked for this kind of event when it arrived. Relay kept it, so you can still send it
                below.
              </p>
            )}
          </Sheet>
          {destinations.length > 0 && <SendTo eventId={event.id} destinations={destinations} />}
        </section>

        <section aria-label="What arrived">
          <SectionHeading title="What arrived">
            <CopyButton text={event.body} label="Copy the payload exactly as it arrived">
              Copy
            </CopyButton>
          </SectionHeading>
          <Sheet>
            <dl className="space-y-1.5 border-b border-rule px-4 py-3 text-sm">
              <Fact name="Arrived">
                <Time at={event.receivedAt} as="exact" />
              </Fact>
              <Fact name="Sent by">
                {source}
                {event.duplicates > 0 && (
                  <span className="text-soft">
                    , {count(event.duplicates + 1, "time")}. Relay kept the first and ignored the {event.duplicates === 1 ? "repeat" : "repeats"}.
                  </span>
                )}
              </Fact>
              <Fact name="Relay’s id">
                <Id value={event.id} label="Copy Relay’s id" />
              </Fact>
              {event.source !== RELAY_SOURCE && (
                <Fact name={`${source}’s id`}>
                  {event.sourceEventId === event.id ? (
                    "It didn’t send one, so Relay can’t tell if this event comes twice."
                  ) : (
                    <Id value={event.sourceEventId} label={`Copy ${source}’s id`} />
                  )}
                </Fact>
              )}
            </dl>
            <div className="px-4 py-3">
              <Payload raw={event.body} />
            </div>
            <details className="border-t border-rule px-4 py-3">
              <summary className="text-sm text-action">Headers it came with</summary>
              <div className="mt-2">
                <HeaderList headers={event.headers} />
              </div>
            </details>
          </Sheet>
        </section>
      </div>
    </>
  );
}

const SearchLink = ({ text }: { text: string }) => (
  <Link href={eventsHref({ q: text })} title="Find every event about this" className="underline decoration-control decoration-1 underline-offset-4 [overflow-wrap:anywhere] hover:text-ink">
    {text}
  </Link>
);

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3">
    <dt className="text-soft">{name}</dt>
    <dd>{children}</dd>
  </div>
);

const Id = ({ value, label }: { value: string; label: string }) => (
  <span className="flex items-start gap-1">
    <code className="min-w-0 font-mono [overflow-wrap:anywhere]">{value}</code>
    <span className="-my-0.5">
      <CopyButton text={value} label={label} />
    </span>
  </span>
);
