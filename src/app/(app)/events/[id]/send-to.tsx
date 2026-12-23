"use client";

import { useId, useState } from "react";
import { sendSelectionTo } from "@/app/actions";
import { Button, useAct } from "@/ui/button";
import { Select } from "@/ui/field";

/** For an app that didn't ask for this kind of event, or didn't exist when it arrived. */
export function SendTo({ eventId, destinations }: { eventId: string; destinations: { id: string; name: string }[] }) {
  const id = useId();
  const [destination, setDestination] = useState("");
  const { busy, act } = useAct();
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm max-sm:w-full">
        Also send it to
      </label>
      <Select id={id} value={destination} onChange={(event) => setDestination(event.target.value)} className="max-sm:flex-1">
        <option value="">Choose a destination</option>
        {destinations.map(({ id, name }) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </Select>
      <Button disabled={!destination || busy} onClick={() => act(() => sendSelectionTo(destination, { eventIds: [eventId] }), () => setDestination(""))}>
        {busy ? "Sending…" : "Send"}
      </Button>
    </div>
  );
}
