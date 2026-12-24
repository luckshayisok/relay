"use client";

import { useState } from "react";
import { resetDemoData } from "@/app/actions";
import { Button, useAct } from "@/ui/button";

/** Asks once, because it throws away whatever the last visitor sent. */
export function Reset() {
  const [asking, setAsking] = useState(false);
  const { busy, act } = useAct();
  if (!asking) return <Button onPress={() => setAsking(true)}>Start the demo over</Button>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm">This removes every event you sent and puts the bad night back.</p>
      <Button look="primary" autoFocus disabled={busy} onPress={() => act(resetDemoData, () => setAsking(false))}>
        {busy ? "Starting over…" : "Start over"}
      </Button>
      <Button look="plain" onPress={() => setAsking(false)}>Keep it</Button>
    </div>
  );
}
