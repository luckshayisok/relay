import { wakeWorker } from "@/server/delivery/wake";
import { acceptWebhook, readBody, Refused } from "@/server/ingest";

/** Delivering continues after the response, so leave room for it. */
export const maxDuration = 300;

/** Where providers send their webhooks: /ingest/stripe, /ingest/shopify, /ingest/anything-else. */
export async function POST(request: Request, { params }: { params: Promise<{ source: string }> }) {
  const { source } = await params;
  try {
    const receipt = await acceptWebhook(source, request.headers, await readBody(request));
    // Only now is it safe to say yes. The event is committed.
    if (!receipt.duplicate) wakeWorker();
    return Response.json({ received: true, ...receipt });
  } catch (error) {
    if (error instanceof Refused) {
      return Response.json({ received: false, error: error.message }, { status: error.status });
    }
    console.error(`Couldn't record an event from ${source}:`, error);
    return Response.json(
      { received: false, error: "Relay couldn't save this event. Please send it again." },
      { status: 503, headers: { "retry-after": "5" } },
    );
  }
}

export function GET() {
  return Response.json({ error: "This address takes webhooks. Send a POST request with a JSON body." }, { status: 405 });
}
