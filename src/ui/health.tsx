import type { DestinationSummary, Health } from "@/server/queries/destinations";
import { Since } from "./clock";

const WORDS: Record<Health, string> = {
  accepting: "Accepting events",
  unsteady: "Last try failed",
  failing: "Not accepting events",
  on_and_off: "Failing on and off",
  paused: "Paused",
  unused: "Nothing sent yet",
};

/** Whether an app is taking events. Only trouble gets a colour. */
export function HealthLabel({ health, since }: Pick<DestinationSummary, "health" | "since">) {
  const trouble = health === "failing" || health === "on_and_off" || health === "unsteady";
  return (
    <span className={trouble ? "text-caution-text" : "text-soft"}>
      {WORDS[health]}
      {since && (
        <>
          {" for "}
          <Since at={since} bare />
        </>
      )}
    </span>
  );
}
