import type { Metadata } from "next";
import Link from "next/link";
import { makeSample } from "@/lib/samples";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { getEvent } from "@/server/queries/events";
import { PROVIDERS } from "@/server/sources";
import { Time } from "@/ui/clock";
import { JourneyRecord } from "@/ui/journey";
import { PageHeading, Sheet } from "@/ui/layout";
import { Behaviours } from "./behaviours";
import { Reset } from "./reset";
import { Sender } from "./sender";

export const metadata: Metadata = { title: "Sandbox" };

export default async function Sandbox({ searchParams }: PageProps<"/sandbox">) {
  const { event: eventId } = await searchParams;
  const [apps, realApps, event] = await Promise.all([
    db.destination.findMany({ where: { kind: "simulated" }, orderBy: { createdAt: "asc" } }),
    db.destination.findMany({ where: { kind: "http", pausedAt: null }, select: { name: true, subscriptions: true } }),
    typeof eventId === "string" ? getEvent(eventId) : null,
  ]);
  const settings = env();
  const signed = Object.entries(PROVIDERS).filter(([, { secretName }]) => settings[secretName]).map(([source]) => source);

  return (
    <>
      <PageHeading title="Sandbox">{settings.DEMO_MODE && <Reset />}</PageHeading>
      <p className="-mt-2 mb-8 max-w-prose text-soft">
        Break an app, send it something, and watch what Relay does. These events are made up, but they take the same path as real
        ones: the same address, the same queue and the same worker.
      </p>

      <Sender
        // Starting the demo over makes new apps. Everything on this page then starts over as well.
        key={apps[0]?.id}
        firstSample={makeSample("stripe", "payment_intent.succeeded")}
        signedSources={signed}
        listeners={[...apps, ...realApps].map(({ name, subscriptions }) => ({ name, subscriptions }))}
        behaviours={
          <Behaviours
            apps={apps.map(({ id, name, pausedAt, timeoutMs, simulatedMode, simulatedStatus, simulatedDelayMs }) => ({
              id, name, paused: pausedAt !== null, timeoutMs,
              behaviour: { mode: simulatedMode, status: simulatedStatus, delayMs: simulatedDelayMs },
            }))}
          />
        }
        watching={
          event && (
            <Sheet>
              <div className="border-b border-rule px-4 py-4 sm:px-5">
                <h3 className="text-lg [overflow-wrap:anywhere]">
                  <Link href={`/events/${event.id}`} className="underline-offset-4 hover:underline">{event.type}</Link>
                </h3>
                <p className="text-sm text-soft">
                  Recorded at <Time at={event.receivedAt} as="clock" />
                  {event.duplicates > 0 && `, and sent again ${event.duplicates === 1 ? "once" : `${event.duplicates} times`}. Relay ignored the ${event.duplicates === 1 ? "repeat" : "repeats"}`}.
                </p>
              </div>
              <div className="divide-y divide-rule">
                {event.journeys.map((journey) => (
                  <JourneyRecord key={journey.destination.id} journey={journey} arrivedAt={event.receivedAt} />
                ))}
                {event.journeys.length === 0 && <p className="px-5 py-5">Relay recorded it, but no destination asks for this kind of event.</p>}
              </div>
            </Sheet>
          )
        }
      />
    </>
  );
}
