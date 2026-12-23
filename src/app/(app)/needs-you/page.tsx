import type { Metadata } from "next";
import Link from "next/link";
import { count, duration, number } from "@/lib/format";
import { openOutages, settledOutages, singleFailures } from "@/server/queries/attention";
import { ButtonLink } from "@/ui/button";
import { Time } from "@/ui/clock";
import { PageHeading, SectionHeading, Sheet } from "@/ui/layout";
import { eventsHref } from "../events/filter";
import { Outage } from "./outage";
import { Stopped } from "./stopped";

export const metadata: Metadata = { title: "Needs you" };

export default async function NeedsYou() {
  const [outages, singles, settled] = await Promise.all([openOutages(), singleFailures(), settledOutages(6)]);
  const needsYou = outages.reduce((sum, { events }) => sum + events.needsYou, 0) + singles.length;
  const inHand = outages.filter(({ events }) => events.needsYou === 0);

  return (
    <>
      <PageHeading title={needsYou > 0 ? `${count(needsYou, "event needs", "events need")} you` : "Nothing needs you"} />

      {needsYou === 0 && (
        <p className="max-w-prose pb-6 text-soft">
          Relay keeps trying when an app fails. When it has to stop, the event waits here with the reason and what to do about it.
        </p>
      )}
      <div className="space-y-8">
        {outages.map((outage) => outage.events.needsYou > 0 && <Outage key={outage.id} outage={outage} />)}
        <Stopped failures={singles} />
      </div>

      {inHand.length > 0 && (
        <section aria-label="Being retried" className={needsYou > 0 ? "mt-14" : ""}>
          <SectionHeading title="Relay is still working on this" />
          <div className="space-y-8">
            {inHand.map((outage) => (
              <Outage key={outage.id} outage={outage} />
            ))}
          </div>
        </section>
      )}

      {settled.length > 0 && (
        <section aria-label="Earlier outages" className="mt-14">
          <SectionHeading title="Earlier outages, now over" />
          <Sheet>
            <ul className="divide-y divide-rule">
              {settled.map(({ id, destination, startedAt, recoveredAt, events }) => (
                <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3">
                  <span>
                    {destination.name} was down for {duration((recoveredAt!.getTime() - startedAt.getTime()) / 1000)}
                    <span className="text-soft">
                      , <Time at={startedAt} as="phrase" />
                    </span>
                  </span>
                  <Link href={eventsHref({ outage: id })} className="text-sm text-action underline underline-offset-4">
                    {outcome(events)}
                  </Link>
                </li>
              ))}
            </ul>
          </Sheet>
        </section>
      )}

      {needsYou === 0 && outages.length === 0 && settled.length === 0 && (
        <ButtonLink href="/sandbox">Break something in the sandbox to see how this works</ButtonLink>
      )}
    </>
  );
}

function outcome({ total, setAside }: { total: number; setAside: number }): string {
  if (setAside === 0) return `All ${number(total)} events arrived`;
  return `${number(total - setAside)} arrived, ${number(setAside)} set aside`;
}
