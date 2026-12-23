import { hasBearer } from "@/server/authorized";
import { deliverAfterResponse } from "@/server/delivery/wake";
import { env } from "@/server/env";

export const maxDuration = 300;

/**
 * "There is work, go and do it." Called by the database whenever a delivery is due
 * (scripts/schedule.sql) and, in case that ever fails, every 15 minutes by Vercel
 * (vercel.json). Extra calls do no harm: a worker that finds nothing due just stops.
 */
export async function POST(request: Request) {
  if (!hasBearer(request, env().CRON_SECRET)) return new Response("Not allowed", { status: 401 });
  // The caller doesn't wait, so tell it that we heard and then start.
  deliverAfterResponse();
  return new Response(null, { status: 202 });
}
