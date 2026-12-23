"use client";

import { useRouter } from "next/navigation";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useRef, useState } from "react";
import { STATE_LABEL } from "@/lib/states";
import type { RegisterMark } from "@/server/queries/overview";
import { ButtonLink } from "./button";
import { Time } from "./clock";
import { Mark } from "./state";

const PER_LINE = 20;

/** Arrow keys walk through the marks the way they are laid out. */
const STEPS: Record<string, number> = {
  ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PER_LINE, ArrowDown: PER_LINE, Home: -Infinity, End: Infinity,
};

/**
 * Every event, one mark each, in the order they arrived. Each line holds twenty and
 * starts with the time of its first event, so an outage shows up as a run of marks
 * with a time next to it.
 */
export function Register({ marks }: { marks: RegisterMark[] }) {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Marks that weren't here when the page opened make a small entrance.
  const [firstSeen] = useState(() => new Set(marks.map(({ id }) => id)));

  const active = marks.find(({ id }) => id === activeId);
  // Tab reaches the register once, at whatever matters most in it.
  const tabStop = active ?? marks.findLast(({ state }) => state === "needs_you") ?? marks.at(-1);

  const idAt = (target: EventTarget) => (target as HTMLElement).closest<HTMLElement>("[data-event]")?.dataset.event ?? null;

  function onKeyDown(event: KeyboardEvent) {
    const step = STEPS[event.key];
    const from = marks.findIndex(({ id }) => id === idAt(event.target));
    if (!step || from < 0) return;
    event.preventDefault();
    const to = marks[Math.min(marks.length - 1, Math.max(0, from + step))];
    container.current?.querySelector<HTMLElement>(`[data-event="${to.id}"]`)?.focus();
  }

  // A fingertip covers several marks, so the first tap only says which one it hit.
  const touched = useRef(false);
  function onClick(event: MouseEvent) {
    const id = idAt(event.target);
    if (!id || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (touched.current) setActiveId(id);
    else router.push(`/events/${id}`);
  }

  const lines = Array.from({ length: Math.ceil(marks.length / PER_LINE) }, (_, i) => marks.slice(i * PER_LINE, (i + 1) * PER_LINE));

  return (
    <div>
      <div
        ref={container}
        role="group"
        aria-label="Every event in the order it arrived. Use the arrow keys to move between them."
        className="grid grid-cols-1 gap-x-8 lg:grid-cols-2"
        onKeyDown={onKeyDown}
        onClick={onClick}
        onPointerDown={(event: PointerEvent) => (touched.current = event.pointerType === "touch")}
        onPointerOver={(event) => event.pointerType === "mouse" && setActiveId(idAt(event.target) ?? activeId)}
        onFocus={(event) => setActiveId(idAt(event.target))}
      >
        {lines.map((line) => (
          <div key={line[0].id} className="grid grid-cols-[2.75rem_repeat(20,minmax(0,1fr))] items-center">
            <span className="text-xs text-soft">
              <Time at={line[0].at} as="minute" />
            </span>
            {line.map((mark, i) => (
              <a
                key={mark.id}
                href={`/events/${mark.id}`}
                data-event={mark.id}
                tabIndex={mark === tabStop ? 0 : -1}
                aria-label={`${mark.type}, ${STATE_LABEL[mark.state]}`}
                className={`flex h-5.5 items-center justify-center focus-visible:outline-offset-0 ${i === PER_LINE / 2 ? "border-l border-rule" : ""} ${mark.id === activeId ? "bg-sheet" : ""}`}
              >
                <Mark state={mark.state} className={firstSeen.has(mark.id) ? "" : "animate-arrive"} />
              </a>
            ))}
          </div>
        ))}
      </div>

      <div className="mt-3 flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {active ? (
          <>
            <Time at={active.at} as="clock" />
            <span className="min-w-0 break-words">{active.type}</span>
            {active.who && <span className="text-soft">{active.who}</span>}
            <span className={active.state === "needs_you" ? "text-warning-text" : "text-soft"}>{STATE_LABEL[active.state]}</span>
            <ButtonLink look="plain" href={`/events/${active.id}`}>
              Open
            </ButtonLink>
          </>
        ) : (
          <span className="text-soft">Each mark is one event, in the order they arrived. Pick one to see what it is.</span>
        )}
      </div>
    </div>
  );
}
