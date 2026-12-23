import { type NextRequest, NextResponse } from "next/server";
import { isValidSession, SESSION_COOKIE } from "@/server/session";

/** Asks for the password before showing any screen, if one is set. */
export function proxy(request: NextRequest) {
  const password = process.env.RELAY_PASSWORD;
  if (!password || isValidSession(request.cookies.get(SESSION_COOKIE)?.value, password)) {
    return NextResponse.next();
  }
  // A script can't do anything with a sign-in screen.
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  return NextResponse.redirect(new URL("/sign-in", request.url));
}

export const config = {
  // Open to everyone: the sign-in screen, the address providers send to, the
  // simulated apps, the two scheduled calls (which check a secret) and static files.
  matcher: ["/((?!sign-in|ingest/|simulated/|api/worker/|api/tidy|_next/|icon).*)"],
};
