import { hasBearer } from "@/server/authorized";
import { env } from "@/server/env";
import { tidy } from "@/server/tidy";

export const maxDuration = 60;

/** Called once a day by Vercel (vercel.json), which sends CRON_SECRET by itself. */
export async function POST(request: Request) {
  if (!hasBearer(request, env().CRON_SECRET)) return new Response("Not allowed", { status: 401 });
  return Response.json(await tidy());
}
