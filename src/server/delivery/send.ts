import { createHmac } from "node:crypto";
import { type Dispatcher, request } from "undici";
import { type Outcome } from "@/lib/explain";
import { judgeStatus, parseRetryAfter } from "@/lib/retry";
import { env } from "../env";
import { agentFor, BlockedAddress } from "../outbound";
import type { Job } from "./claim";

/** Enough of the answer to see what went wrong, without storing whole error pages. */
const KEPT_RESPONSE_BYTES = 4096;

export type SendResult = {
  outcome: Exclude<Outcome, "abandoned">;
  requestHeaders: Record<string, string>;
  responseStatus: number | null;
  responseBody: string | null;
  retryAfterSec: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number;
};

/** Makes one HTTP request and reports what happened. Never throws. */
export async function send(job: Job): Promise<SendResult> {
  const headers = buildHeaders(job);
  const started = performance.now();
  const result = {
    requestHeaders: hideSignatures(headers),
    responseStatus: null,
    responseBody: null,
    retryAfterSec: null,
    errorCode: null,
    errorMessage: null,
  };
  const elapsed = () => Math.round(performance.now() - started);

  try {
    const response = await request(job.url, {
      method: "POST",
      headers,
      body: job.event.body,
      dispatcher: agentFor(job.url, job.destination.kind === "simulated"),
      // One limit for the whole exchange: connecting, waiting and reading.
      signal: AbortSignal.timeout(job.destination.timeoutMs),
      headersTimeout: 0,
      bodyTimeout: 0,
    });
    return {
      ...result,
      // The status is the answer. A body that then stalls doesn't change it.
      outcome: judgeStatus(response.statusCode) === "delivered" ? "delivered" : "http_error",
      responseStatus: response.statusCode,
      responseBody: await readStart(response.body),
      retryAfterSec: parseRetryAfter(firstValue(response.headers["retry-after"])),
      durationMs: elapsed(),
    };
  } catch (error) {
    return { ...result, ...describeFailure(error), durationMs: elapsed() };
  }
}

function describeFailure(error: unknown): Pick<SendResult, "outcome" | "errorCode" | "errorMessage"> {
  const { name, code, message } = error as Error & { code?: string };
  if (name === "TimeoutError") return { outcome: "timeout", errorCode: null, errorMessage: null };
  return {
    outcome: error instanceof BlockedAddress ? "blocked" : "network_error",
    errorCode: code ?? name,
    // Connecting to several addresses at once fails with an empty message.
    errorMessage: message || null,
  };
}

function buildHeaders({ event, delivery, number }: Job): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(event.headers as Record<string, string>),
    "user-agent": "Relay/1.0",
    // The same for every try and every replay, so an app that remembers the ids
    // it has handled never does the work twice.
    "idempotency-key": event.id,
    "relay-event-id": event.id,
    "relay-event-source": event.source,
    "relay-event-type": event.type,
    "relay-delivery-id": delivery.id,
    "relay-attempt": String(number),
  };
  if (delivery.replayId) headers["relay-replay-id"] = delivery.replayId;

  const secret = env().RELAY_SIGNING_SECRET;
  if (secret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${timestamp}.${event.body}`).digest("hex");
    headers["relay-signature"] = `t=${timestamp},v1=${signature}`;
  }
  return headers;
}

/** The attempt log shows headers on screen, and a signature is a credential. */
function hideSignatures(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, /signature|hmac/.test(name) ? "(hidden)" : value]),
  );
}

async function readStart(body: Dispatcher.ResponseData["body"]): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of body) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= KEPT_RESPONSE_BYTES) break;
    }
  } catch {
    // It broke off or ran out of time. What did arrive is still worth showing.
  }
  const start = Buffer.concat(chunks).subarray(0, KEPT_RESPONSE_BYTES).toString("utf8");
  // Postgres can't store null characters, and failing to save the result would
  // leave the delivery stuck.
  return start.replaceAll("\0", "\uFFFD") || null;
}

const firstValue = (header: string | string[] | undefined) => (Array.isArray(header) ? header[0] : header);
