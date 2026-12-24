import Link from "next/link";
import { count } from "@/lib/format";
import { openOutages, pulse, singleFailures } from "@/server/queries/attention";
import { listDestinations } from "@/server/queries/destinations";
import { listEvents } from "@/server/queries/events";
import { getRegister, hasAnyEvents, stalledSince, type Window, WINDOWS } from "@/server/queries/overview";
import { ButtonLink } from "@/ui/button";
import { EventLines } from "@/ui/event-lines";
import { HealthLabel } from "@/ui/health";
import { SectionHeading, Sheet } from "@/ui/layout";
import { Register } from "@/ui/register";
import { TryHistory } from "@/ui/try-history";
import { IngestAddresses } from "./destinations/ingest-addresses";
import { Ledger } from "./ledger";
import { Verdict } from "./verdict";

const WINDOW_NAMES: Record<Window, string> = { "1h": "hour", "24h": "24 hours", "7d": "7 days" };

export default async function Overview({ searchParams }: PageProps<"/">) {
  const asked = String((await searchParams).window ?? "");
  const window: Window = Object.hasOwn(WINDOWS, asked) ? (asked as Window) : "24h";

  const [{ needsYou }, register, outages, singles, stalled, destinations, latest] = await Promise.all([
    pulse(),
    getRegister(window),
    openOutages(),
    singleFailures(),
    stalledSince(),
    listDestinations(),
    listEvents({}, { size: 7 }),
  ]);
  if (register.total === 0 && !(await hasAnyEvents())) return <NothingYet hasDestination={destinations.length > 0} />;

  return (
    <>
      <Verdict
        needsYou={needsYou}
        register={register}
        during={WINDOW_NAMES[window]}
        outages={outages}
        singles={singles}
        stalled={stalled}
        destinations={destinations}
      />

      <section aria-labelledby="register" className="grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 id="register" className="text-lg">
              Every event from the last {WINDOW_NAMES[window]}
            </h2>
            <nav aria-label="Time range" className="flex gap-4 text-sm">
              {(Object.keys(WINDOWS) as Window[]).map((name) => (
                <Link
                  key={name}
                  href={name === "24h" ? "/" : `/?window=${name}`}
                  scroll={false}
                  aria-current={name === window ? "true" : undefined}
                  className="py-1 text-soft hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-2 aria-[current]:underline-offset-6"
                >
                  {name === "1h" ? "1 hour" : WINDOW_NAMES[name]}
                </Link>
              ))}
            </nav>
          </div>
          {register.total === 0 ? (
            <p className="py-6 text-soft">Nothing arrived in the last {WINDOW_NAMES[window]}. Try a longer range.</p>
          ) : (
            <Register marks={register.marks} />
          )}
          {register.total > register.marks.length && (
            <p className="text-sm text-soft">
              These are the latest {register.marks.length}. The totals count all {count(register.total, "event")}.
            </p>
          )}
        </div>
        <Ledger register={register} window={window} />
      </section>

      <div className="mt-12 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <section aria-labelledby="destinations">
          <SectionHeading title="Where events go">
            <Link href="/destinations" className="text-sm text-action underline underline-offset-4">
              All destinations
            </Link>
          </SectionHeading>
          <Sheet>
            {destinations.length === 0 ? (
              <p className="p-4">
                Events are being recorded, but there’s nowhere to send them.{" "}
                <Link href="/destinations/new" className="text-action underline underline-offset-4">
                  Add a destination
                </Link>
              </p>
            ) : (
              <ul className="divide-y divide-rule">
                {destinations.map((destination) => (
                  <li key={destination.id} className="grid grid-cols-1 items-start gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_18rem]">
                    <div className="min-w-0">
                      <Link href={`/destinations/${destination.id}`} className="block truncate hover:underline hover:underline-offset-4">
                        {destination.name}
                      </Link>
                      <p className="text-sm">
                        <HealthLabel {...destination} />
                        {destination.needsYou > 0 && (
                          <span className="text-warning-text">
                            {", "}
                            {count(destination.needsYou, "needs", "need")} you
                          </span>
                        )}
                      </p>
                    </div>
                    <TryHistory history={destination.history} successRate={destination.successRate} />
                  </li>
                ))}
              </ul>
            )}
          </Sheet>
        </section>
        <section aria-labelledby="latest">
          <SectionHeading title="Latest events">
            <Link href="/events" className="text-sm text-action underline underline-offset-4">
              All events
            </Link>
          </SectionHeading>
          <Sheet>
            <EventLines events={latest} />
          </Sheet>
        </section>
      </div>
    </>
  );
}

function NothingYet({ hasDestination }: { hasDestination: boolean }) {
  return (
    <>
      <header className="max-w-3xl pt-10 pb-8">
        <h1 className="text-verdict">No events yet.</h1>
        <p className="mt-4 text-lg text-soft">
          Give these addresses to the services that send you webhooks. Or{" "}
          <Link href="/sandbox" className="text-action underline underline-offset-4">
            send a made-up event from the sandbox
          </Link>{" "}
          to see what happens to it.
        </p>
      </header>
      <IngestAddresses />
      {!hasDestination && (
        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
          <p className="max-w-prose">Then say which apps should get those events. Relay keeps everything until you do.</p>
          <ButtonLink look="primary" href="/destinations/new">
            Add a destination
          </ButtonLink>
        </div>
      )}
    </>
  );
}
