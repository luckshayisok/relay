"use client";

import { useActionState } from "react";
import { signIn } from "@/app/actions";
import { Button } from "@/ui/button";
import { Input } from "@/ui/field";

export default function SignIn() {
  const [problem, submit, checking] = useActionState(signIn, null);
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 pb-24">
      <h1 className="text-xl">Relay</h1>
      <p className="mt-1 text-soft">Your team shares one password.</p>
      <form action={submit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="password" className="mb-1.5 block">Password</label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "password-problem" : undefined}
            className="w-full"
          />
          {problem && <p id="password-problem" role="alert" className="mt-1.5 text-sm text-warning-text">{problem}</p>}
        </div>
        <Button type="submit" look="primary" disabled={checking} className="w-full">
          {checking ? "Checking…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
