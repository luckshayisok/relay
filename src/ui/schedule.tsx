import { count, duration, shortDuration } from "@/lib/format";
import { guaranteedCoverageSec, type RetryPolicy, schedule } from "@/lib/retry";

/** The waits between tries, from the same function the worker uses to make them. */
export function Schedule({ policy }: { policy: RetryPolicy }) {
  const waits = schedule(policy);
  const growing = waits.filter((wait) => wait < policy.maxDelaySec);
  const steady = waits.length - growing.length;

  const steps = growing.map(shortDuration);
  if (steady > 0) {
    steps.push(`${steps.length > 0 ? "then " : ""}${shortDuration(policy.maxDelaySec)}${steady > 1 ? ` ${count(steady, "time")}` : ""}`);
  }

  if (waits.length === 0) return <p className="text-soft">Relay tries once. If that fails, the event needs you right away.</p>;
  return (
    <div className="space-y-2">
      <p>
        {count(policy.maxAttempts, "try", "tries")}. The app can be down for {duration(guaranteedCoverageSec(policy))} before anyone has to
        do anything.
      </p>
      <p className="text-soft tabular-nums">After a failure Relay waits up to {steps.join(", ")}. Then it stops and tells you.</p>
    </div>
  );
}
