import type { Metadata } from "next";
import Link from "next/link";
import { millis, number, percent } from "@/lib/format";
import { listDestinations } from "@/server/queries/destinations";
import { ButtonLink } from "@/ui/button";
import { HealthLabel } from "@/ui/health";
import { PageHeading, SectionHeading, Sheet } from "@/ui/layout";
import { TryHistory } from "@/ui/try-history";
import { IngestAddresses } from "./ingest-addresses";

export const metadata: Metadata = { title: "Destinations" };

export default async function Destinations() {
  const destinations = await listDestinations();
  return (
    <>
      <PageHeading title="Destinations">
        <ButtonLink look="primary" href="/destinations/new">
          Add a destination
        </ButtonLink>
      </PageHeading>

      {destinations.length === 0 ? (
        <p className="max-w-prose pb-6 text-soft">
          A destination is an app that should hear about events. Relay records events either way, so you can add one later and
          send it what it missed.
        </p>
      ) : (
        <Sheet>
          <ul className="divide-y divide-rule">
            {destinations.map((destination) => (
              <li
                key={destination.id}
                className="grid grid-cols-3 items-start gap-x-4 gap-y-4 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_18rem_repeat(3,5.5rem)] lg:gap-x-8"
              >
                <div className="col-span-3 min-w-0 lg:col-span-1">
                  <Link href={`/destinations/${destination.id}`} className="block truncate text-lg hover:underline hover:underline-offset-4">
                    {destination.name}
                  </Link>
                  <p className="text-sm">
                    <HealthLabel {...destination} />
                  </p>
                </div>
                <div className="col-span-3 lg:col-span-1">
                  <TryHistory history={destination.history} />
                </div>
                <Figure name="Tries accepted" value={destination.successRate === null ? "None yet" : percent(destination.successRate)} />
                <Figure name="Usually takes" value={destination.medianMs === null ? "Unknown" : millis(destination.medianMs)} />
                {destination.needsYou > 0 ? (
                  <Figure
                    name="Need you"
                    alarm
                    value={<Link href={`/events?state=needs_you&destination=${destination.id}`} className="underline underline-offset-4">{number(destination.needsYou)}</Link>}
                  />
                ) : (
                  <Figure name="Waiting" value={number(destination.waiting)} />
                )}
              </li>
            ))}
          </ul>
        </Sheet>
      )}

      <section aria-label="Addresses for your services" className="mt-14">
        <SectionHeading title="Where your services send events" />
        <IngestAddresses />
      </section>
    </>
  );
}

const Figure = ({ name, value, alarm = false }: { name: string; value: React.ReactNode; alarm?: boolean }) => (
  <p className={alarm ? "text-warning-text" : ""}>
    <span className={`block text-xs ${alarm ? "" : "text-soft"}`}>{name}</span>
    <span className="tabular-nums">{value}</span>
  </p>
);
