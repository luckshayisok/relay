import { type EventState, STATE_LABEL } from "@/lib/states";

/**
 * One mark means one event, on every screen. Filled means finished and hollow means
 * not yet. Only the ones that need someone are large, so they can be found without
 * relying on colour.
 */
const MARKS: Record<EventState, string> = {
  needs_you: "h-4 w-3 bg-warning",
  retrying: "h-3 w-2.5 border-2 border-caution",
  sending: "h-3 w-2.5 border-2 border-caution animate-in-flight",
  held: "h-3 w-2.5 border-2 border-quiet",
  set_aside: "h-1 w-2.5 bg-quiet",
  recovered: "h-3 w-2.5 bg-ok",
  delivered: "h-3 w-2.5 bg-quiet",
  unrouted: "h-3 w-2.5 border border-dashed border-quiet",
};

export function Mark({ state, className = "" }: { state: EventState; className?: string }) {
  return <span aria-hidden className={`inline-block max-w-full shrink-0 rounded-[1px] transition-colors duration-500 ${MARKS[state]} ${className}`} />;
}

export function StateLabel({ state, children }: { state: EventState; children?: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap ${state === "needs_you" ? "text-warning-text" : ""}`}>
      <span className="flex w-3 justify-center">
        <Mark state={state} />
      </span>
      {children ?? STATE_LABEL[state]}
    </span>
  );
}
