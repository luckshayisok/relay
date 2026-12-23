import { resultLabel } from "@/lib/explain";
import { RELAY_SOURCE, wants } from "@/lib/subscriptions";
import type { Db } from "./db";
import type { Job } from "./delivery/claim";
import type { SendResult } from "./delivery/send";
import { appUrl } from "./env";
import { recordEvent } from "./ingest";

export const ALERT_TYPE = "relay.needs_attention";

/**
 * Tells someone that Relay gave up on an event.
 *
 * An alert is an ordinary event that Relay sends to itself, so it is stored,
 * retried and visible like any other. Any destination can subscribe to `relay:*`.
 * It is written in the same transaction as the failure it reports.
 *
 * One outage raises one alert, however many events it catches: they share an
 * event id, and the second one is a duplicate.
 */
export async function raiseAlert(tx: Db, job: Job, result: SendResult, incidentId: string | null): Promise<void> {
  // An alert about a failing alert would fail too, and raise another.
  if (job.event.source === RELAY_SOURCE) return;

  const destinations = await tx.destination.findMany({ select: { subscriptions: true } });
  if (!destinations.some(({ subscriptions }) => wants(subscriptions, RELAY_SOURCE, ALERT_TYPE))) return;

  const app = job.destination.name;
  const lastAnswer = resultLabel(result);
  const what = incidentId
    ? `Events are failing at ${app} and Relay has stopped retrying some of them.`
    : `${job.event.type} didn't reach ${app}, and Relay has stopped retrying it.`;

  const body = {
    type: ALERT_TYPE,
    // Slack's incoming webhooks show this field, so an alert can go straight there.
    text: `${what} Last answer: ${lastAnswer}. ${appUrl()}/needs-you`,
    destination: { id: job.destination.id, name: app },
    event: { id: job.event.id, source: job.event.source, type: job.event.type },
    incident_id: incidentId,
    last_answer: lastAnswer,
  };
  await recordEvent(tx, {
    source: RELAY_SOURCE,
    sourceEventId: `gave-up-on:${incidentId ?? job.delivery.id}`,
    type: ALERT_TYPE,
    rawBody: JSON.stringify(body),
    body,
    headers: { "content-type": "application/json" },
  });
}
