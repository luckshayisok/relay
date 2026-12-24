"use client";

import Link from "next/link";
import { type ComponentProps, type ReactNode, useTransition } from "react";
import type { ActionResult } from "@/app/actions";
import { say } from "./toast";

const LOOKS = {
  primary: "bg-action text-on-action hover:bg-action-strong px-4",
  secondary: "border border-control bg-sheet text-ink hover:border-ink px-3.5",
  plain: "text-action underline decoration-1 underline-offset-4 hover:decoration-2",
};
export type Look = keyof typeof LOOKS;

const buttonClass = (look: Look) =>
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-md py-1.5 text-sm transition-colors disabled:opacity-55 sm:min-h-9 ${LOOKS[look]}`;

type ButtonProps = Omit<ComponentProps<"button">, "onClick"> & {
  look?: Look;
  /** What it does. Leave it out for the button that submits the form around it. */
  onPress?: () => void;
};

/**
 * On a slow phone a page can be seen up to a second before its script has started.
 * A click in that second is lost. A form that is sent in that second isn't, because
 * React keeps it and runs its action once it can. So a button that does something is
 * a form of its own.
 */
export function Button({ look = "secondary", className = "", onPress, ...props }: ButtonProps) {
  const button = <button type="submit" {...props} className={`${buttonClass(look)} ${className}`} />;
  if (!onPress) return button;
  return (
    <form action={() => { onPress(); }} className="contents">
      {button}
    </form>
  );
}

export function ButtonLink({ look = "secondary", className = "", ...props }: ComponentProps<typeof Link> & { look?: Look }) {
  return <Link {...props} className={`${buttonClass(look)} ${className}`} />;
}

/** Runs a server action and says how it went. */
export function useAct() {
  const [busy, start] = useTransition();
  const act = (action: () => Promise<ActionResult>, onDone?: () => void) =>
    start(async () => {
      try {
        const result = await action();
        say(result);
        if (result.ok) onDone?.();
      } catch {
        say({ ok: false, message: "Relay didn't answer, so this may not have happened. Check your connection and try again." });
      }
    });
  return { busy, act };
}

type ActButtonProps = {
  action: () => Promise<ActionResult>;
  children: ReactNode;
  /** What the label changes to while it runs, for example "Replaying…". */
  busyLabel: string;
  look?: Look;
  disabled?: boolean;
  className?: string;
};

export function ActButton({ action, children, busyLabel, look, disabled, className }: ActButtonProps) {
  const { busy, act } = useAct();
  return (
    <Button look={look} disabled={busy || disabled} className={className} onPress={() => act(action)}>
      {busy ? busyLabel : children}
    </Button>
  );
}
