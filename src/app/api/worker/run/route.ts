import { timingSafeEqual } from "node:crypto";
import { drain } from "@/server/delivery/worker";
import { env } from "@/server/env";

export const maxDuration = 300;

/**
 * Called by the database's own scheduler when a delivery is due and nobody is
 * working on it. See scripts/schedule.sql.
 */
export async function POST(request: Request) {
  const secret = env().WORKER_SECRET;
  if (!secret || !hasToken(request, secret)) return new Response("Not allowed", { status: 401 });

  const tries = await drain({ budgetMs: 200_000, lingerMs: 8_000 });
  return Response.json({ tries });
}

function hasToken(request: Request, secret: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
