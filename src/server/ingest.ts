import { newId } from "@/lib/ids";
import { RELAY_SOURCE, wants } from "@/lib/subscriptions";
import { db, type Db } from "./db";
import { describeEvent } from "./describe";
import { env } from "./env";
import { identifyUnknownSource, type JsonObject, providerOf, SOURCE_NAME } from "./sources";

export const MAX_BODY_BYTES = 1024 * 1024;

/** A request we won't record, with the reason in words the sender's logs can show. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Receipt = {
  id: string;
  /** We already had it. The first copy is the one that gets delivered. */
  duplicate: boolean;
  /** How many destinations it is owed to. */
  deliveries: number;
};

/**
 * Takes in one webhook. When this returns, the event and everything it owes are
 * committed. When it throws, nothing was written and the sender must be told so.
 */
export async function acceptWebhook(source: string, headers: Headers, rawBody: string): Promise<Receipt> {
  if (!SOURCE_NAME.test(source) || source === RELAY_SOURCE) {
    throw new Refused(404, `"${source}" can't be used as a source name. Use lowercase letters, numbers and dashes.`);
  }
  if (headers.get("content-type")?.includes("form-urlencoded")) {
    throw new Refused(415, "Send JSON. In GitHub, set the webhook's content type to application/json.");
  }

  const provider = providerOf(source);
  const secret = provider && env()[provider.secretName];
  if (secret && !provider.isSignedBy(secret, rawBody, headers)) {
    throw new Refused(401, `The ${provider.label} signature is missing, too old or doesn't match.`);
  }

  const body = parseObject(rawBody);
  const { sourceEventId, type } = provider ? provider.identify(headers, body) : identifyUnknownSource(headers, body);
  if (sourceEventId && sourceEventId.length > 200) {
    throw new Refused(400, "The event id is longer than 200 characters.");
  }
  const forwarded = ["content-type", ...(provider?.forward ?? [])]
    .map((name) => [name, headers.get(name)] as const)
    .filter((entry): entry is [string, string] => entry[1] !== null);

  return db.$transaction((tx) =>
    recordEvent(tx, {
      source,
      sourceEventId,
      type: type.slice(0, 200),
      rawBody,
      body,
      headers: Object.fromEntries(forwarded),
    }),
  );
}

type NewEvent = {
  source: string;
  sourceEventId: string | null;
  type: string;
  rawBody: string;
  body: JsonObject;
  headers: Record<string, string>;
};

/**
 * Writes the event and one delivery per interested destination.
 *
 * Has to run inside a transaction: an event without its deliveries would look
 * recorded and never go anywhere.
 */
export async function recordEvent(tx: Db, event: NewEvent): Promise<Receipt> {
  const id = newId("evt");
  const { customer, reference, amount, currency } = describeEvent(event.source, event.body);

  // The unique key on (source, source_event_id) settles races: if two copies
  // arrive together, the second waits here and then finds the first.
  // `xmax = 0` is only true for a row this statement inserted.
  const [row] = await tx.$queryRaw<{ id: string; inserted: boolean }[]>`
    INSERT INTO event (id, source, source_event_id, type, body, headers, customer, reference, amount, currency)
    VALUES (${id}, ${event.source}, ${event.sourceEventId ?? id}, ${event.type}, ${event.rawBody},
            ${JSON.stringify(event.headers)}::jsonb, ${customer}, ${reference}, ${amount}, ${currency})
    ON CONFLICT (source, source_event_id) DO UPDATE SET duplicates = event.duplicates + 1
    RETURNING id, (xmax = 0) AS inserted`;
  if (!row.inserted) return { id: row.id, duplicate: true, deliveries: 0 };

  // Paused destinations are included. Their deliveries wait until they resume.
  const destinations = await tx.destination.findMany({ select: { id: true, subscriptions: true } });
  const owedTo = destinations.filter((destination) => wants(destination.subscriptions, event.source, event.type));
  await tx.delivery.createMany({
    data: owedTo.map((destination) => ({ id: newId("dlv"), eventId: id, destinationId: destination.id })),
  });

  return { id, duplicate: false, deliveries: owedTo.length };
}

function parseObject(rawBody: string): JsonObject {
  let body: unknown;
  try {
    // A byte order mark is harmless, but JSON.parse stops at it.
    body = JSON.parse(rawBody.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Refused(400, `The body isn't valid JSON: ${(error as Error).message}`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Refused(400, "The body has to be a JSON object.");
  }
  return body as JsonObject;
}

/** Reads the body without trusting Content-Length, which can be missing or wrong. */
export async function readBody(request: Request): Promise<string> {
  const tooLarge = () => new Refused(413, `The body is larger than ${MAX_BODY_BYTES / 1024} KB.`);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) throw tooLarge();
  if (!request.body) throw new Refused(400, "The body is empty.");

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw tooLarge();
    chunks.push(chunk);
  }

  try {
    // Strict, because storing a repaired version would no longer be what was sent.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Refused(400, "The body isn't valid UTF-8 text.");
  }
}
