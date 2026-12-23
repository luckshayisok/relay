import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, type ReactNode } from "react";
import { setPaused } from "@/app/actions";
import { describeSubscriptions } from "@/lib/describe-subscriptions";
import { count, millis, percent } from "@/lib/format";
import { db } from "@/server/db";
import { listDestinations } from "@/server/queries/destinations";
import { listEvents } from "@/server/queries/events";
import { sourceLabel } from "@/server/sources";
import { ActButton, ButtonLink } from "@/ui/button";
import { CopyButton } from "@/ui/copy";
import { EventLines } from "@/ui/event-lines";
import { HealthLabel } from "@/ui/health";
import { SectionHeading, Sheet } from "@/ui/layout";
import { Schedule } from "@/ui/schedule";
import { TryHistory } from "@/ui/try-history";
import { eventsHref } from "../../events/filter";

const find = cache((id: string) => db.destination.findUnique({ where: { id } }));

export async function generateMetadata({ params }: PageProps<"/destinations/[id]">): Promise<Metadata> {
  return { title: (await find((await params).id))?.name ?? "Destination not found" };
}

export default async function DestinationPage({ params, searchParams }: PageProps<"/destinations/[id]">) {
  const { id } = await params;
  const [destination, summaries, latest] = await Promise.all([find(id), listDestinations(), listEvents({ destinationId: id }, { size: 8 })]);
  const summary = summaries.find((each) => each.id === id);
  if (!destination || !summary) notFound();
  const justSaved = (await searchParams).saved !== undefined;

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 pt-8 pb-7">
        <div className="min-w-0">
          <h1 className="text-xl [overflow-wrap:anywhere]">{destination.name}</h1>
          <p className="mt-1">
            <HealthLabel {...summary} />
            {summary.health === "paused" && summary.waiting > 0 && (
              <span className="text-soft">. Relay is holding {count(summary.waiting, "event")} for it.</span>
            )}
          </p>
          {justSaved && <p role="status" className="mt-2 text-ok-text">Saved. Events use these settings from now on.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <ActButton
            look={destination.pausedAt ? "primary" : "secondary"}
            busyLabel={destination.pausedAt ? "Resuming…" : "Pausing…"}
            action={setPaused.bind(null, id, destination.pausedAt === null)}
          >
            {destination.pausedAt ? "Resume" : "Pause"}
          </ActButton>
          <ButtonLink href={`/destinations/${id}/edit`}>Edit</ButtonLink>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Sheet className="divide-y divide-rule">
          <div className="px-4 py-5 sm:px-5">
            <TryHistory history={summary.history} />
            <p className="mt-3">
              {summary.successRate === null
                ? "Nothing was sent here in the last 24 hours."
                : `It accepted ${percent(summary.successRate)} of ${count(summary.tries, "try", "tries")}` +
                  (summary.medianMs === null ? "." : ` and usually takes ${millis(summary.medianMs)}.`)}
              {summary.needsYou > 0 && (
                <>
                  {" "}
                  <Link href="/needs-you" className="text-warning-text underline underline-offset-4">
                    {count(summary.needsYou, "event needs", "events need")} you
                  </Link>
                </>
              )}
            </p>
          </div>
          <Setting name="Address">
            {destination.kind === "http" ? (
              <span className="flex items-start gap-2">
                <code className="min-w-0 font-mono text-sm leading-6 [overflow-wrap:anywhere]">{destination.url}</code>
                <CopyButton text={destination.url!} label="Copy the address" />
              </span>
            ) : (
              <>
                A simulated app inside Relay.{" "}
                <Link href="/sandbox" className="text-action underline underline-offset-4">
                  Choose how it behaves
                </Link>
              </>
            )}
          </Setting>
          <Setting name="Receives">{describeSubscriptions(destination.subscriptions, sourceLabel)}</Setting>
          <Setting name="If it fails">
            <Schedule policy={destination} />
          </Setting>
          <Setting name="Limits">
            It has {count(destination.timeoutMs / 1000, "second")} to answer, and gets at most {count(destination.maxInFlight, "request")} at
            once.
          </Setting>
        </Sheet>

        <section aria-label="Latest events">
          <SectionHeading title="Latest events">
            {latest.length > 0 && (
              <Link href={eventsHref({ destination: id })} className="text-sm text-action underline underline-offset-4">
                All of them
              </Link>
            )}
          </SectionHeading>
          <Sheet>
            {latest.length > 0 ? <EventLines events={latest} /> : <p className="px-4 py-4 text-soft">Nothing has been sent here yet.</p>}
          </Sheet>
        </section>
      </div>
    </>
  );
}

const Setting = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-x-6 gap-y-0.5 px-4 py-4 sm:grid-cols-[7rem_minmax(0,1fr)] sm:px-5">
    <h2 className="text-soft">{name}</h2>
    <div>{children}</div>
  </div>
);
