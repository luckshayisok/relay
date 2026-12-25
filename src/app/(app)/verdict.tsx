import type { ReactNode } from "react";
import { replayOutage } from "@/app/actions";
import { count, downtime, list, number } from "@/lib/format";
import type { OutageReport, SingleFailure } from "@/server/queries/attention";
import type { DestinationSummary } from "@/server/queries/destinations";
import type { Register } from "@/server/queries/overview";
import { ActButton, ButtonLink } from "@/ui/button";
import { Time } from "@/ui/clock";

type Situation = {
  /** Events, not deliveries: one that failed at two apps counts once. */
  needsYou: number;
  register: Register;
  /** The range on screen, as words: "24 hours". */
  during: string;
  outages: OutageReport[];
  singles: SingleFailure[];
  stalled: Date | null;
  destinations: DestinationSummary[];
};

/** Answers "are my events safe, and is there something I have to do?" before anything else. */
export function Verdict(situation: Situation) {
  const { title, body, action } = judge(situation);
  return (
    <header className="max-w-3xl pt-10 pb-10">
      <h1 className="text-verdict">{title}</h1>
      <p className="mt-4 text-lg text-soft">{body}</p>
      {action && <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">{action}</div>}
    </header>
  );
}

function judge(situation: Situation): { title: string; body: ReactNode; action?: ReactNode } {
  const { needsYou, register, during, outages, singles, stalled, destinations } = situation;
  // The list is sorted by urgency, so this is the one to talk about.
  const gaveUp = outages.find(({ events }) => events.needsYou > 0);
  // Something that needs a person is the headline, but it must not hide any other app that is down.
  const down = outages.filter((outage) => outage.recoveredAt === null && outage !== gaveUp);
  const downApps = list(down.map(({ destination }) => destination.name));
  const [are, arent, they, them] = down.length === 1 ? ["is", "isn’t", "it", "it"] : ["are", "aren’t", "they", "them"];
  const waiting = down.some(({ events }) => events.waiting > 0);
  // One event can be waiting for two apps, so the numbers of several apps can't be added up.
  const held = down.length === 1 ? count(down[0].events.waiting, "event") : "the events";
  const meanwhile =
    down.length > 0
      ? ` ${downApps} ${arent} accepting anything right now${waiting ? `, and Relay is holding on to ${held} for ${them}` : ""}.`
      : "";

  if (stalled) {
    return {
      title: "Deliveries have stopped.",
      body: (
        <>
          Relay is still recording every event, but nothing has gone out since <Time at={stalled} as="phrase" />. The part that
          delivers them isn’t running. Start it again and everything that’s waiting goes out by itself.
        </>
      ),
      action: <ButtonLink href="/events?state=moving">See what’s waiting</ButtonLink>,
    };
  }

  if (needsYou > 0) {
    const title = `${count(needsYou, "event needs", "events need")} you.`;
    if (!gaveUp) {
      const [it, apps] = [needsYou === 1 ? "it" : "them", new Set(singles.map(({ destination }) => destination.name))];
      return {
        title,
        body: `Relay couldn’t get ${it} to ${list([...apps])}, so it stopped trying and kept ${it} for you.${meanwhile}`,
        action: <ButtonLink look="primary" href="/needs-you">See why</ButtonLink>,
      };
    }
    const app = gaveUp.destination.name;
    const rest = needsYou - gaveUp.events.needsYou;
    const these = rest > 0 ? `${number(gaveUp.events.needsYou)} of them` : "these";
    const others = outages.filter(({ id, recoveredAt, events }) => id !== gaveUp.id && recoveredAt && events.needsYou > 0);
    const alsoMissing = new Set([...others, ...singles].map(({ destination }) => destination.name));
    const elsewhere =
      rest > 0
        ? ` ${rest === 1 ? "One more was" : `${number(rest)} more were`} stopped for another reason.`
        : alsoMissing.size > 0
          ? ` ${list([...alsoMissing])} missed some of them too.`
          : "";
    if (!gaveUp.recoveredAt) {
      return {
        title,
        body: (
          <>
            {app} {gaveUp.onAndOff ? "has been failing on and off" : "hasn’t accepted anything"} since{" "}
            <Time at={gaveUp.startedAt} as="phrase" />.{" "}
            {gaveUp.lastFailure?.answer ? `Its last answer was ${gaveUp.lastFailure.answer}.` : gaveUp.lastFailure?.what} Nothing is
            lost, but it has to be working again before {these} can go through.
            {elsewhere}
            {meanwhile}
          </>
        ),
        action: <ButtonLink look="primary" href="/needs-you">See what to do</ButtonLink>,
      };
    }
    return {
      title,
      body: (
        <>
          {app} {downtime(gaveUp.startedAt, gaveUp.recoveredAt, gaveUp.onAndOff)} from{" "}
          <Time at={gaveUp.startedAt} as="phrase" />. It came back, but Relay had already{" "}
          {gaveUp.events.rejected > 0 ? "stopped sending" : "run out of tries for"} {these}.
          {elsewhere}
          {meanwhile}
        </>
      ),
      // Replaying into an app that is down again would only use up the tries again.
      action: gaveUp.downAgain ? (
        <ButtonLink look="primary" href="/needs-you">See what to do</ButtonLink>
      ) : (
        <>
          <ActButton look="primary" busyLabel="Replaying…" action={replayOutage.bind(null, gaveUp.id, "all")}>
            Replay {count(gaveUp.events.needsYou, "event")} to {app}
          </ActButton>
          <ButtonLink look="plain" href="/needs-you">
            See what happened first
          </ButtonLink>
        </>
      ),
    };
  }

  if (down.length > 0) {
    const deadlines = down.flatMap(({ givesUpAt }) => givesUpAt?.getTime() ?? []);
    return {
      title: `${downApps} ${arent} accepting events.`,
      body: !waiting ? `Nothing is waiting for ${them} right now. Relay finds out whether ${they} ${are} back with the next event.` : (
        <>
          Relay is holding on to {held} for {them} and keeps trying, so there’s nothing for you to do yet.
          {deadlines.length > 0 && (
            <>
              {" "}
              If {they} {arent} back by <Time at={new Date(Math.min(...deadlines))} as="phrase" />, the first of these events will need you.
            </>
          )}
        </>
      ),
      action: <ButtonLink href="/needs-you">See what’s going on</ButtonLink>,
    };
  }

  const title = "Every event is accounted for.";
  const moving = (register.byState.retrying ?? 0) + (register.byState.sending ?? 0);
  if (moving > 0) {
    return { title, body: `${count(moving, "is", "are")} still on ${moving === 1 ? "its" : "their"} way. Relay is taking care of ${moving === 1 ? "it" : "them"}.` };
  }
  const paused = destinations.find(({ health, waiting }) => health === "paused" && waiting > 0);
  if (paused) {
    return {
      title,
      body: `${paused.name} is paused, so Relay is holding ${count(paused.waiting, "event")} until you resume it.`,
      action: <ButtonLink href={`/destinations/${paused.id}`}>Go to {paused.name}</ButtonLink>,
    };
  }

  const { total, byState } = register;
  if (total === 0) return { title, body: `Nothing arrived in the last ${during}, and nothing is waiting.` };
  if (byState.unrouted === total) {
    const them = total === 1 ? "it" : "them";
    return {
      title: "Recorded, but not going anywhere yet.",
      body: `${count(total, "event")} arrived in the last ${during}, and no app is set to receive ${them}. Relay keeps ${them}, so you can still send ${them} on.`,
      action:
        destinations.length === 0 ? (
          <ButtonLink look="primary" href="/destinations/new">Add a destination</ButtonLink>
        ) : (
          <ButtonLink look="primary" href="/destinations">See what each app receives</ButtonLink>
        ),
    };
  }
  const { delivered = 0, recovered = 0 } = byState;
  let body = `${count(total, "event")} arrived in the last ${during}.`;
  if (delivered === total) body += ` ${total === 1 ? "It" : "All of them"} got through first time.`;
  // Either Relay or a person sent these again, so it doesn't claim the credit.
  if (recovered > 0) body += ` ${number(recovered)} needed more than one try, but ${recovered === 1 ? "it" : "they all"} got there.`;
  return { title, body };
}
