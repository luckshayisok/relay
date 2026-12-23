import { z } from "zod";
import { progressOf } from "@/server/queries/events";

const Ids = z.array(z.string().max(60)).max(500);

/** The sandbox asks this once a second while a batch of events is on its way. */
export async function POST(request: Request) {
  const ids = Ids.safeParse(await request.json().catch(() => null));
  if (!ids.success) return Response.json({ error: "Send a list of up to 500 event ids." }, { status: 400 });
  return Response.json(await progressOf(ids.data));
}
