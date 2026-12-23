import { Check } from "lucide-react";
import type { ReactNode } from "react";

export type Step = { title: string; body?: ReactNode; actions?: ReactNode; done?: boolean };

/**
 * What to do, in the order to do it. The order matters: replaying before the app is
 * back only makes the same events fail again. The first step that isn't done is the
 * one that stands out.
 */
export function Steps({ steps }: { steps: Step[] }) {
  const current = steps.findIndex(({ done }) => !done);
  return (
    <ol className="space-y-5">
      {steps.map(({ title, body, actions, done }, i) => (
        <li key={title} className="grid grid-cols-[2rem_minmax(0,1fr)]" aria-current={i === current ? "step" : undefined}>
          <span
            aria-hidden
            className={`flex size-6 items-center justify-center rounded-sm text-sm font-bold ${
              done ? "text-ok-text" : i === current ? "bg-ink text-sheet" : "border border-control text-soft"
            }`}
          >
            {done ? <Check size={18} /> : i + 1}
          </span>
          <div className="max-w-prose">
            <h3 className={i === current ? "font-bold" : ""}>
              {title}
              {done && <span className="sr-only"> (done)</span>}
            </h3>
            {body && <div className="mt-0.5 text-soft">{body}</div>}
            {actions && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">{actions}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
