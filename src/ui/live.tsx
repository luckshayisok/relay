"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useTransition } from "react";

/** Keeps the page current: often while something is being delivered, rarely otherwise, never in a hidden tab. */
export function Live({ moving }: { moving: boolean }) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();

  const update = useEffectEvent(() => {
    // On a slow connection, wait for the last update instead of piling up more.
    if (!loading && document.visibilityState === "visible") startLoading(() => router.refresh());
  });

  useEffect(() => {
    const timer = setInterval(update, moving ? 1500 : 12_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [moving]);

  return null;
}
