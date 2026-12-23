import { hasBearer } from "@/server/authorized";
import { drain } from "@/server/delivery/worker";
import { env } from "@/server/env";

export const maxDuration = 300;

/**
 * Called by the database's own scheduler when a delivery is due and nobody is
 * working on it. See scripts/schedule.sql.
 */
export async function POST(request: Request) {
  if (!hasBearer(request, env().WORKER_SECRET)) return new Response("Not allowed", { status: 401 });
  const tries = await drain({ budgetMs: 200_000, lingerMs: 8_000 });
  return Response.json({ tries });
}
