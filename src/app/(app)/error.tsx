"use client";

import { useEffect } from "react";
import { Button } from "@/ui/button";

export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <div className="py-16">
      <h1 className="text-xl">This screen couldn’t be loaded.</h1>
      <p className="mt-2 max-w-prose text-soft">
        Something went wrong while putting it together. That doesn’t change anything Relay has recorded.
        {error.digest && ` The server log has the details under ${error.digest}.`}
      </p>
      <Button look="primary" onClick={reset} className="mt-5">Try again</Button>
    </div>
  );
}
