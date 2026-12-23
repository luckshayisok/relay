import { setTimeout as sleep } from "node:timers/promises";
import { newId } from "@/lib/ids";
import { db } from "@/server/db";

export const maxDuration = 60;

const FAILURES: Record<number, string> = {
  401: "invalid webhook signature",
  404: "no route matches POST /webhooks",
  422: "unknown field: discount_codes[0].kind",
  429: "too many requests",
  500: "TypeError: Cannot read properties of undefined (reading 'line_items')",
  502: "upstream connection failed",
  503: "service unavailable",
};

/**
 * The receiving end of a simulated destination. Relay's worker reaches it over
 * HTTP like any other app. The only difference is that you choose the answer.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const app = await db.destination.findFirst({ where: { id, kind: "simulated" } });
  if (!app) return Response.json({ error: "No simulated destination here." }, { status: 404 });

  const eventId = request.headers.get("relay-event-id") ?? "";
  const status = app.simulatedMode === "fail" ? app.simulatedStatus : 200;

  // It does what we ask every receiving app to do: remember which events it has
  // handled, and say yes to a repeat without doing the work again.
  const handledBefore = await db.simulatedReceipt.count({
    where: { destinationId: id, eventId, status: { lt: 300 } },
  });

  // Written down before the wait. A slow app has the event long before it answers.
  await db.$executeRaw`
    INSERT INTO simulated_receipt (id, destination_id, event_id, attempt, status)
    SELECT ${newId("rcp")}, ${id}, event.id, ${Number(request.headers.get("relay-attempt")) || 1}, ${status}
    FROM event WHERE event.id = ${eventId}`;

  if (app.simulatedMode === "slow") await sleep(app.simulatedDelayMs);
  if (status >= 300) {
    return Response.json({ error: FAILURES[status] ?? "request failed" }, { status });
  }
  return Response.json(handledBefore ? { ok: true, note: "already handled, skipped" } : { ok: true });
}
