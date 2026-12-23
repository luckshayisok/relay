import type { ReactNode } from "react";
import { replayOutage } from "@/app/actions";
import { count, duration, number } from "@/lib/format";
import type { OutageReport, SingleFailure } from "@/server/queries/attention";
import type { DestinationSummary } from "@/server/queries/destinations";
import type { Register } from "@/server/queries/overview";
import { ActButton, ButtonLink } from "@/ui/button";
import { Time } from "@/ui/clock";

type Situation = {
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

function judge({ register, during, outages, singles, stalled, destinations }: Situation): { title: string; body: ReactNode; action?: ReactNode } {
  const inOutages = outages.reduce((sum, { events }) => sum + events.needsYou, 0);
  const needsYou = inOutages + singles.length;
  // The list is sorted by urgency, so the first of each kind is the one to talk about.
  const down = outages.find(({ recoveredAt }) => recoveredAt === null);
  const gaveUp = outages.find(({ events }) => events.needsYou > 0);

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
      return {
        title,
        body: `Trying again wouldn’t have helped, so Relay stopped and kept ${needsYou === 1 ? "it" : "them"} for you.`,
        action: <ButtonLink look="primary" href="/needs-you">See why</ButtonLink>,
      };
    }
    const app = gaveUp.destination.name;
    if (!gaveUp.recoveredAt) {
      return {
        title,
        body: (
          <>
            {app} hasn’t accepted anything since <Time at={gaveUp.startedAt} as="phrase" />
            {gaveUp.lastFailure && `. Its last answer was ${gaveUp.lastFailure.label}`}. Nothing is lost, but it has to be
            working again before these can go through.
          </>
        ),
        action: <ButtonLink look="primary" href="/needs-you">See what to do</ButtonLink>,
      };
    }
    const lasted = duration((gaveUp.recoveredAt.getTime() - gaveUp.startedAt.getTime()) / 1000);
    const rest = needsYou - gaveUp.events.needsYou;
    return {
      title,
      body: (
        <>
          {app} was down for {lasted} from <Time at={gaveUp.startedAt} as="phrase" />. It’s answering again, but Relay had
          already run out of tries for {rest > 0 ? number(gaveUp.events.needsYou) : "these"}.
          {rest > 0 && ` ${rest === 1 ? "One more was" : `${number(rest)} more were`} stopped for another reason.`}
        </>
      ),
      action: (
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

  if (down) {
    return {
      title: `${down.destination.name} isn’t answering.`,
      body: (
        <>
          Relay is holding on to {count(down.events.waiting, "event")} for it and keeps trying, so there’s nothing for you to do
          yet.
          {down.givesUpAt && (
            <>
              {" "}
              If it isn’t back by <Time at={down.givesUpAt} as="phrase" />, the first of them will need you.
            </>
          )}
        </>
      ),
      action: <ButtonLink href="/needs-you">See what it’s answering</ButtonLink>,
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
  const recovered = register.byState.recovered ?? 0;
  return {
    title,
    body:
      register.total === 0
        ? `Nothing arrived in the last ${during}, and nothing is waiting.`
        : `${count(register.total, "event")} arrived in the last ${during}. ` +
          (recovered > 0 ? `${number(recovered)} needed more than one try, and Relay saw to that.` : "All of them got through first time."),
  };
}
