"use client";

import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { ActionResult } from "@/app/actions";

/** The one message on screen. A new one replaces it. */
let message: ActionResult | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export function say(next: ActionResult | null) {
  message = next;
  clearTimeout(timer);
  // Good news can leave by itself. A problem stays until it has been read.
  if (next?.ok) timer = setTimeout(() => say(null), 6000);
  listeners.forEach((tell) => tell());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function Toaster() {
  const shown = useSyncExternalStore(subscribe, () => message, () => null);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-20 z-30 flex justify-center md:bottom-6">
      {shown && (
        <div className="pointer-events-auto flex max-w-lg items-start gap-3 rounded-md bg-ink py-3 pr-2 pl-4 text-sm text-ground">
          <p className="min-w-0 flex-1">{shown.message}</p>
          <button type="button" onClick={() => say(null)} aria-label="Dismiss" className="-my-1 rounded-sm p-1.5 focus-visible:outline-ground">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
