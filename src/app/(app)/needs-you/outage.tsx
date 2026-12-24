import Link from "next/link";
import type { ReactNode } from "react";
import { applyRetryPreset, checkOutage, replayOutage, setPaused } from "@/app/actions";
import { count, duration, number } from "@/lib/format";
import { guaranteedCoverageSec, RETRY_PRESETS, schedule } from "@/lib/retry";
import { STATE_LABEL } from "@/lib/states";
import type { OutageReport } from "@/server/queries/attention";
import { ActButton, ButtonLink } from "@/ui/button";
import { Since, Time } from "@/ui/clock";
import { CopyButton } from "@/ui/copy";
import { Sheet } from "@/ui/layout";
import { ResponseBody } from "@/ui/payload";
import { Mark } from "@/ui/state";
import { eventsHref } from "../events/filter";
import { type Step, Steps } from "./steps";

/** One outage as one problem, however many events it caught. */
export function Outage({ outage }: { outage: OutageReport }) {
  const { destination, startedAt, recoveredAt, events, answers, customers, marks } = outage;
  const app = destination.name;
  const lasted = recoveredAt && duration((recoveredAt.getTime() - startedAt.getTime()) / 1000);

  return (
    <Sheet>
      <article aria-labelledby={outage.id}>
        <header className="px-4 pt-5 sm:px-6">
          <h2 id={outage.id} className="text-xl">
            {recoveredAt ? `${app} was down for ${lasted}` : `${app} isn’t accepting events`}
          </h2>
          <p className="mt-1 text-soft">
            {recoveredAt ? (
              <>
                From <Time at={startedAt} as="minute" /> to <Time at={recoveredAt} as="phrase" />.{" "}
              </>
            ) : (
              <>
                Since <Time at={startedAt} as="phrase" />, <Since at={startedAt} bare /> so far.{" "}
              </>
            )}
            {standing(outage)}
            {outage.givesUpAt && events.needsYou === 0 && (
              <>
                {" "}
                It keeps trying until at least <Time at={outage.givesUpAt} as="phrase" />.
              </>
            )}
          </p>
        </header>

        <div className="grid grid-cols-1 gap-x-12 gap-y-8 px-4 pt-6 pb-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Steps steps={stepsFor(outage)} />

          <dl className="space-y-5 lg:border-l lg:border-rule lg:pl-6">
            <Fact name={`The ${count(events.total, "event")} it caught`}>
              <ul className="mt-1.5 flex flex-wrap gap-0.5">
                {marks.map(({ id, state }) => (
                  <li key={id} className="flex h-5 w-3.5">
                    <Link href={`/events/${id}`} prefetch={false} aria-label={STATE_LABEL[state]} title={STATE_LABEL[state]} className="flex flex-1 items-center justify-center">
                      <Mark state={state} />
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={eventsHref({ outage: outage.id })} className="mt-1.5 inline-block text-sm text-action underline underline-offset-4">
                See them in a list
              </Link>
            </Fact>
            {answers.length > 0 && (
              <Fact name="What came back">
                {answers.map(({ label, count }) => (
                  <span key={label} className="flex justify-between gap-4">
                    {label} <span className="tabular-nums">{number(count)}</span>
                  </span>
                ))}
              </Fact>
            )}
            {customers.length > 0 && (
              <Fact name={count(customers.length, "customer") + " affected"}>
                <details>
                  <summary className="text-sm text-action underline underline-offset-4">Show who</summary>
                  <ul className="mt-1 max-h-52 overflow-auto text-sm">
                    {customers.map((customer) => (
                      <li key={customer} className="py-0.5">
                        <Link href={eventsHref({ q: customer, outage: outage.id })} prefetch={false} className="hover:underline hover:underline-offset-4 [overflow-wrap:anywhere]">
                          {customer}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <CopyButton text={customers.join("\n")} label="Copy the list of customers">Copy list</CopyButton>
                </details>
              </Fact>
            )}
          </dl>
        </div>
      </article>
    </Sheet>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="text-sm text-soft">{name}</dt>
    <dd>{children}</dd>
  </div>
);

function standing({ recoveredAt, downAgain, events: { total, arrived, waiting, needsYou, rejected } }: OutageReport): string {
  if (needsYou === 0) {
    if (waiting === 0) return "";
    const doing = recoveredAt && !downAgain ? "Relay is sending" : "Relay is holding on to";
    return arrived === 0 ? `${doing} ${count(waiting, "event")}.` : `${number(arrived)} of ${count(total, "event")} ${arrived === 1 ? "has" : "have"} arrived. ${doing} the rest.`;
  }
  const rest = waiting > 0 ? ` ${count(waiting, "is", "are")} still being tried.` : "";
  if (rejected === 0) return `Relay ran out of tries for ${count(needsYou, "event")}.${rest}`;
  const why = rejected === needsYou ? ", because trying again would get the same answer" : "";
  return `Relay stopped sending ${count(needsYou, "event")}${why}.${rest}`;
}

function stepsFor(outage: OutageReport): Step[] {
  const { id, destination, recoveredAt, downAgain, events, lastFailure, suggestedPreset } = outage;
  const app = destination.name;
  const steps: Step[] = [];
  const canCheck = !destination.paused && events.waiting + events.needsYou > 0;
  const replayAll = (look: "primary" | "secondary") => (
    <ActButton look={look} busyLabel="Replaying…" action={replayOutage.bind(null, id, "all")}>
      Replay {count(events.needsYou, "event")}
    </ActButton>
  );

  if (destination.paused) {
    steps.push({
      title: `Resume ${app}`,
      body: "It’s paused, so nothing goes out to it until you do.",
      actions: (
        <ActButton look="primary" busyLabel="Resuming…" action={setPaused.bind(null, destination.id, false)}>
          Resume {app}
        </ActButton>
      ),
    });
  }

  if (recoveredAt && downAgain) {
    steps.push({
      title: `Get ${app} working`,
      body: (
        <>
          It came back at <Time at={recoveredAt} as="phrase" />, but it hasn’t accepted anything since{" "}
          <Time at={downAgain.startedAt} as="phrase" />.
        </>
      ),
      actions: <ButtonLink href={`#${downAgain.id}`}>See what’s wrong now</ButtonLink>,
    });
  } else if (recoveredAt) {
    steps.push({
      title: `${app} came back`,
      body: <>The first event got through at <Time at={recoveredAt} as="phrase" />.</>,
      done: true,
    });
  } else {
    steps.push({
      title: `Get ${app} working`,
      body: lastFailure && (
        <>
          <p>
            {lastFailure.answer ? `Its last answer was ${lastFailure.answer}, ` : "The last try was "}
            <Since at={lastFailure.at} />. {lastFailure.what} {lastFailure.look}
          </p>
          {lastFailure.body && (
            <div className="mt-3">
              <ResponseBody body={lastFailure.body} />
            </div>
          )}
          <p className="mt-2">
            {events.waiting > 0
              ? "Relay notices by itself when it’s back and then sends everything that’s still waiting."
              : "Relay finds out whether it’s back with the next event for it."}
            {canCheck && " To find out right away, send it one event."}
          </p>
        </>
      ),
      actions: canCheck && (
        <ActButton
          look="primary"
          busyLabel="Sending…"
          action={events.waiting > 0 ? checkOutage.bind(null, id) : replayOutage.bind(null, id, "one")}
        >
          Send one event to check
        </ActButton>
      ),
    });
  }

  if (events.needsYou > 0) {
    steps.push({
      title: `Replay the ${count(events.needsYou, "event")} that didn’t get through`,
      body:
        events.needsYou === 1
          ? `If it did arrive after all, ${app} can recognise it by its idempotency key.`
          : `They go out oldest first, at most ${number(destination.maxInFlight)} at a time so ${app} isn’t flooded. If one did arrive after all, ${app} can recognise it by its idempotency key.`,
      actions: recoveredAt && !downAgain && !destination.paused ? (
        <>
          {replayAll("primary")}
          {events.needsYou > 1 && (
            <ActButton look="plain" busyLabel="Sending…" action={replayOutage.bind(null, id, "one")}>
              Send only the oldest first
            </ActButton>
          )}
        </>
      ) : (
        replayAll("secondary")
      ),
    });
  } else if (recoveredAt && events.waiting > 0) {
    steps.push({ title: `Wait for the last ${count(events.waiting, "event")}`, body: "Relay is taking care of them, so you don’t have to stay on this page." });
  }

  if (suggestedPreset) {
    const tries = schedule(destination).length + 1;
    steps.push({
      title: "Give it longer next time",
      body: (
        <>
          {app} is set to {count(tries, "try", "tries")} over about {duration(guaranteedCoverageSec(destination))}. The {suggestedPreset}{" "}
          schedule keeps going for at least {duration(guaranteedCoverageSec(RETRY_PRESETS[suggestedPreset]))}, so{" "}
          {recoveredAt ? "Relay would have got these through without you" : "Relay would still be trying, and nothing would need you yet"}.
        </>
      ),
      actions: (
        <ActButton busyLabel="Saving…" action={applyRetryPreset.bind(null, destination.id, suggestedPreset)}>
          Use the {suggestedPreset} schedule
        </ActButton>
      ),
    });
  }
  return steps;
}
