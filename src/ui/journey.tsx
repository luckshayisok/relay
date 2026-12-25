import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { replayDeliveries, setDeliveriesAside, tryDeliveriesNow } from "@/app/actions";
import { duration, millis } from "@/lib/format";
import { explain, explainStop, resultLabel } from "@/lib/explain";
import type { EventState } from "@/lib/states";
import type { Journey } from "@/server/queries/events";
import { ActButton } from "./button";
import { Time, Until } from "./clock";
import { HeaderList, ResponseBody } from "./payload";
import { Mark, StateLabel } from "./state";

type Delivery = Journey["deliveries"][number];
type Attempt = Delivery["attempts"][number];

/** What happened between one event and one app: where it stands, what to do, and every try. */
export function JourneyRecord({ journey, arrivedAt }: { journey: Journey; arrivedAt: Date }) {
  const { destination, current, state, deliveries } = journey;
  const everyTry = deliveries.flatMap(({ attempts }) => attempts);
  return (
    <article aria-label={destination.name} className="px-4 py-5 sm:px-5">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-lg">
          <Link href={`/destinations/${destination.id}`} className="underline-offset-4 hover:underline">
            {destination.name}
          </Link>
        </h3>
        <StateLabel state={state} />
      </header>
      <Standing journey={journey} arrivedAt={arrivedAt} />
      <ol className="mt-5 space-y-5">
        {deliveries.map((delivery, i) => (
          <li key={delivery.id}>
            {(deliveries.length > 1 || delivery.replayId) && (
              <h4 className="mb-2 text-sm text-soft">
                {delivery.replayId ? (
                  <>
                    {/* The first one can't repeat anything: the event wasn't meant for this app until then. */}
                    {i === 0 ? "Sent by hand" : "Replayed"} <Time at={delivery.createdAt} as="phrase" />
                  </>
                ) : (
                  "Sent when it arrived"
                )}
              </h4>
            )}
            <Tries delivery={delivery} everyTry={everyTry} app={destination.name} endState={delivery === current ? state : null} />
          </li>
        ))}
      </ol>
    </article>
  );
}

/** The current situation in words, with the one or two things that can be done about it. */
function Standing({ journey: { destination, current, state }, arrivedAt }: { journey: Journey; arrivedAt: Date }) {
  const app = destination.name;
  const last = current.attempts.findLast(({ outcome }) => outcome !== null);
  const reason = last && last.outcome !== "delivered" ? explain(last, app) : null;
  const ids = [current.id];
  const sendAgain = (label: string, look: "primary" | "secondary" | "plain") => (
    <ActButton look={look} busyLabel="Replaying…" action={replayDeliveries.bind(null, ids)}>
      {label}
    </ActButton>
  );

  switch (state) {
    case "needs_you":
      return (
        <Situation actions={<>{sendAgain("Replay", "primary")}<ActButton busyLabel="Setting aside…" action={setDeliveriesAside.bind(null, ids)}>Set aside</ActButton></>}>
          <p>
            {explainStop(current.stopReason, current.attemptCount, app)} {current.stopReason === "out_of_tries" && reason?.what}
          </p>
          {reason && <p className="text-soft">{reason.look}</p>}
          {last?.responseBody && <ResponseBody body={last.responseBody} />}
        </Situation>
      );
    case "retrying":
      return (
        <Situation actions={<ActButton busyLabel="Trying…" action={tryDeliveriesNow.bind(null, ids)}>Try now</ActButton>}>
          <p>
            {reason ? `${reason.what} ` : ""}Relay tries again <Until at={current.nextAttemptAt!} />. That will be try{" "}
            {current.attemptCount + 1} of {destination.maxAttempts}.
          </p>
          {reason && <p className="text-soft">{reason.look}</p>}
        </Situation>
      );
    case "sending":
      return (
        <Situation>
          <p>{last || current.attempts.length > 0 ? `Waiting for ${app} to answer.` : "Going out now."}</p>
        </Situation>
      );
    case "held":
      return (
        <Situation>
          <p>
            {app} is paused, so Relay is keeping this one.{" "}
            <Link href={`/destinations/${destination.id}`} className="text-action underline underline-offset-4">
              Resume {app}
            </Link>{" "}
            and it goes out.
          </p>
        </Situation>
      );
    case "set_aside":
      return (
        <Situation actions={sendAgain("Replay", "secondary")}>
          <p>Someone decided this one doesn’t have to arrive. It can still be replayed.</p>
        </Situation>
      );
    default:
      return (
        <Situation actions={sendAgain("Send it again", "plain")}>
          <p className="text-soft">
            {last && (
              <>
                Accepted <Time at={last.completedAt ?? last.startedAt} as="phrase" />
                {state === "recovered" && `, ${duration(((last.completedAt ?? last.startedAt).getTime() - arrivedAt.getTime()) / 1000)} after it arrived at Relay`}.
              </>
            )}
          </p>
        </Situation>
      );
  }
}

const Situation = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
  <div className="mt-2 max-w-prose space-y-2">
    {children}
    {actions && <div className="flex flex-wrap items-center gap-3 pt-1">{actions}</div>}
  </div>
);

/** With more tries than this, the ones in the middle are folded away. */
const MOST_SHOWN = 7;

type TriesProps = {
  delivery: Delivery;
  /** Also the ones from the deliveries before and after this one. */
  everyTry: Attempt[];
  app: string;
  endState: EventState | null;
};

function Tries({ delivery, everyTry, app, endState }: TriesProps) {
  const { attempts } = delivery;
  const folded = attempts.length > MOST_SHOWN ? attempts.slice(1, -4) : [];
  const row = (attempt: Attempt) => {
    const i = attempts.indexOf(attempt);
    const earlier = everyTry.slice(0, everyTry.indexOf(attempt));
    return <Try key={attempt.id} attempt={attempt} before={attempts[i - 1]} app={app} mark={markFor(attempt, delivery, earlier)} />;
  };
  const labels = new Set(folded.map(resultLabel));

  return (
    <ol>
      {attempts.slice(0, folded.length ? 1 : undefined).map(row)}
      {folded.length > 0 && (
        <li>
          <details className="group">
            <summary className="ml-22 list-none py-2 text-sm text-action underline underline-offset-4 group-open:hidden">
              Show {folded.length} more tries{labels.size === 1 && `, all ${[...labels][0]}`}
            </summary>
            <ol>{folded.map(row)}</ol>
          </details>
        </li>
      )}
      {folded.length > 0 && attempts.slice(-4).map(row)}
      {endState === "retrying" && (
        <li className="grid grid-cols-[4rem_1.5rem_1fr] text-sm">
          <span />
          <Wait seconds={null} />
          <span className="py-1 text-soft">
            Next try at <Time at={delivery.nextAttemptAt!} as="clock" />
          </span>
        </li>
      )}
      {attempts.length === 0 && endState !== "retrying" && <li className="text-sm text-soft">Not sent yet.</li>}
    </ol>
  );
}

/** A try is red only if it was the one that made Relay stop, and green only if one before it had failed. */
function markFor(attempt: Attempt, { stopReason, attempts }: Delivery, earlier: Attempt[]): EventState {
  if (attempt.outcome === null) return "sending";
  if (attempt.outcome === "delivered") return earlier.some(({ outcome }) => outcome !== "delivered") ? "recovered" : "delivered";
  return stopReason && attempt === attempts.at(-1) ? "needs_you" : "retrying";
}

const Wait = ({ seconds }: { seconds: number | null }) => (
  <span className="relative flex justify-center">
    <span className="w-px bg-rule" />
    {seconds !== null && <span className="absolute top-1/2 left-7 -translate-y-1/2 text-xs whitespace-nowrap text-soft">{duration(seconds)} later</span>}
  </span>
);

function Try({ attempt, before, app, mark }: { attempt: Attempt; before?: Attempt; app: string; mark: EventState }) {
  const { what, look } = explain(attempt, app);
  return (
    <li>
      {before && (
        <div className="grid h-6 grid-cols-[4rem_1.5rem_1fr]" aria-hidden>
          <span />
          <Wait seconds={(attempt.startedAt.getTime() - (before.completedAt ?? before.startedAt).getTime()) / 1000} />
        </div>
      )}
      <details className="group rounded-sm open:bg-well">
        <summary className="grid list-none grid-cols-[4rem_1.5rem_1fr_auto_1.25rem] items-center py-1 hover:bg-well">
          <span className="text-sm text-soft">
            <Time at={attempt.startedAt} as="clock" />
          </span>
          <span className="flex justify-center">
            <Mark state={mark} />
          </span>
          <span className="min-w-0 pl-1">
            <span className="sr-only">Try {attempt.number}: </span>
            {resultLabel(attempt)}
          </span>
          <span className="pr-1 text-sm text-soft tabular-nums">{attempt.durationMs !== null && millis(attempt.durationMs)}</span>
          <ChevronRight size={16} aria-hidden className="text-soft transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-4 px-3 pt-2 pb-4 sm:pl-23">
          {attempt.outcome !== "delivered" && (
            <p>
              {what} {look && <span className="text-soft">{look}</span>}
            </p>
          )}
          {attempt.responseStatus && (
            <Detail title="It answered">
              <ResponseBody body={attempt.responseBody} />
            </Detail>
          )}
          {attempt.errorMessage && (
            <Detail title="The error in detail">
              <p className="text-sm [overflow-wrap:anywhere]">{attempt.errorMessage}</p>
            </Detail>
          )}
          <Detail title="Relay sent it to">
            <code className="block font-mono text-sm [overflow-wrap:anywhere]">{attempt.url}</code>
          </Detail>
          <Detail title="With these headers">
            <HeaderList headers={attempt.requestHeaders} />
          </Detail>
        </div>
      </details>
    </li>
  );
}

const Detail = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <h5 className="mb-1 text-sm text-soft">{title}</h5>
    {children}
  </div>
);
