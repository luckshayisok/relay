import { count, duration, shortDuration } from "@/lib/format";
import { guaranteedCoverageSec, type RetryPolicy, schedule } from "@/lib/retry";

/** The waits between tries, from the same function the worker uses to make them. */
export function Schedule({ policy }: { policy: RetryPolicy }) {
  const waits = schedule(policy);
  const growing = waits.filter((wait) => wait < policy.maxDelaySec);
  const steady = waits.length - growing.length;

  if (waits.length === 0) return <p className="text-soft">Relay tries once. If that fails, the event needs you right away.</p>;
  return (
    <div className="space-y-2">
      <p>
        {count(policy.maxAttempts, "try", "tries")}. The app can be down for {duration(guaranteedCoverageSec(policy))} before anyone has to
        do anything.
      </p>
      <p className="text-soft">
        After a failure Relay waits up to{" "}
        {growing.map((wait, i) => (
          <span key={i} className="whitespace-nowrap tabular-nums">
            {shortDuration(wait)}
            {i < growing.length - 1 || steady > 0 ? ", " : ""}
          </span>
        ))}
        {steady > 0 && (
          <span className="tabular-nums">
            {growing.length > 0 ? "then " : ""}
            {shortDuration(policy.maxDelaySec)}
            {steady > 1 && ` ${count(steady, "time")}`}
          </span>
        )}
        . Then it stops and tells you.
      </p>
    </div>
  );
}
