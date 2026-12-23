/**
 * What the screens call each state. The rules that decide which one applies are in
 * the `current_delivery` view, so SQL and the interface can't disagree.
 */
export type DeliveryState =
  | "needs_you"
  | "retrying"
  | "sending"
  | "held"
  | "set_aside"
  | "recovered"
  | "delivered";

/** An event is in the worst state of any of its deliveries, or has none. */
export type EventState = DeliveryState | "unrouted";

/** Same order as `severity` in the view, which counts from 1. */
const BY_SEVERITY: DeliveryState[] = [
  "needs_you", "retrying", "sending", "held", "set_aside", "recovered", "delivered",
];

export const stateFromSeverity = (severity: number | null): EventState =>
  severity === null ? "unrouted" : BY_SEVERITY[severity - 1];

export const STATE_LABEL: Record<EventState, string> = {
  needs_you: "Needs you",
  retrying: "Retrying",
  sending: "Sending",
  held: "Held",
  set_aside: "Set aside",
  recovered: "Recovered",
  delivered: "Delivered",
  unrouted: "No destination",
};

/** The choices in the status filter, and which severities each one covers. */
export const STATE_FILTERS = {
  needs_you: { label: "Needs you", severities: [1] },
  moving: { label: "Retrying or sending", severities: [2, 3] },
  held: { label: "Held for a paused app", severities: [4] },
  recovered: { label: "Recovered", severities: [6] },
  delivered: { label: "Delivered first time", severities: [7] },
  set_aside: { label: "Set aside", severities: [5] },
  unrouted: { label: "No destination", severities: [] },
} as const;

export type StateFilter = keyof typeof STATE_FILTERS;
