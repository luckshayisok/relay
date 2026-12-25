"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { newId } from "@/lib/ids";
import { count, number } from "@/lib/format";
import { RETRY_PRESETS } from "@/lib/retry";
import { STATE_FILTERS } from "@/lib/states";
import { SUBSCRIPTION_PATTERN } from "@/lib/subscriptions";
import { db } from "@/server/db";
import { wakeWorker } from "@/server/delivery/wake";
import { resetDemo } from "@/server/demo";
import { env } from "@/server/env";
import { urlProblem } from "@/server/outbound";
import { eventIdsMatching, failedDeliveryIds } from "@/server/queries/events";
import { replay, sendToDestination, setAside, tryNow } from "@/server/replay";
import { isPassword, isValidSession, newSession, SESSION_COOKIE, SESSION_SECONDS } from "@/server/session";
import { providerOf } from "@/server/sources";

export type ActionResult = { ok: boolean; message: string };

/** Something the person can fix. The message is shown as it is. */
class Problem extends Error {}

/**
 * Every action goes through here. The proxy checks the password for pages, but an
 * action can be called without visiting one, so it is checked again.
 */
async function act(work: () => Promise<string>): Promise<ActionResult> {
  const password = env().RELAY_PASSWORD;
  if (password && !isValidSession((await cookies()).get(SESSION_COOKIE)?.value, password)) redirect("/sign-in");
  try {
    const message = await work();
    refresh();
    return { ok: true, message };
  } catch (error) {
    if (error instanceof Problem) return { ok: false, message: error.message };
    console.error("An action failed:", error);
    return { ok: false, message: "That didn’t work and nothing was changed. Try again in a moment." };
  }
}

const Ids = z.array(z.string().max(60)).min(1).max(5000);
const Id = z.string().max(60);
/** The most events one press can affect. */
const MOST_AT_ONCE = 5000;
const REQUESTED_BY = "operator";

// Replaying and retrying

function replayMessage({ started, skipped }: { started: number; skipped: number }): string {
  if (started === 0) return "Nothing to replay. Those events are already on their way or have arrived.";
  const rest = skipped > 0 ? ` ${count(skipped, "other")} had already moved on and ${skipped === 1 ? "was" : "were"} left alone.` : "";
  return `Replaying ${count(started, "event")}.${rest}`;
}

export async function replayDeliveries(deliveryIds: string[]): Promise<ActionResult> {
  return act(async () => {
    const result = await replay(Ids.parse(deliveryIds), deliveryIds.length === 1 ? "single" : "selection", REQUESTED_BY);
    wakeWorker();
    return replayMessage(result);
  });
}

/** Deliveries of one outage, in the same order as the marks on the page. */
const oldestOf = (incidentId: string, status: "failed" | "pending", take: number) =>
  db.delivery.findMany({
    where: { incidentId: Id.parse(incidentId), status, supersededAt: null },
    // The id decides between events that arrived in the same millisecond.
    orderBy: [{ event: { receivedAt: "asc" } }, { eventId: "asc" }],
    take,
    select: { id: true },
  });

const SENT_ONE = "Sent the oldest event. This page shows what comes back.";

/** `howMany: "one"` sends only the oldest event, to find out whether the app is ready for the rest. */
export async function replayOutage(incidentId: string, howMany: "one" | "all"): Promise<ActionResult> {
  return act(async () => {
    const failed = await oldestOf(incidentId, "failed", howMany === "one" ? 1 : MOST_AT_ONCE);
    const result = await replay(failed.map(({ id }) => id), "incident", REQUESTED_BY);
    wakeWorker();
    return howMany === "one" && result.started ? SENT_ONE : replayMessage(result);
  });
}

/**
 * Finds out whether an app is back by sending it the oldest event that is still
 * waiting. One is enough: if it gets through, the others that are waiting follow
 * by themselves.
 */
export async function checkOutage(incidentId: string): Promise<ActionResult> {
  return act(async () => {
    const [waiting] = await oldestOf(incidentId, "pending", 1);
    const started = waiting ? await tryNow([waiting.id]) : 0;
    wakeWorker();
    return started ? SENT_ONE : "Nothing is waiting any more.";
  });
}

export async function tryDeliveriesNow(deliveryIds: string[]): Promise<ActionResult> {
  return act(async () => {
    const started = await tryNow(Ids.parse(deliveryIds));
    wakeWorker();
    return started ? "Trying again now." : "This one is no longer waiting.";
  });
}

export async function setDeliveriesAside(deliveryIds: string[]): Promise<ActionResult> {
  return act(async () => {
    const changed = await setAside(Ids.parse(deliveryIds));
    return changed ? `Set aside ${count(changed, "event")}. You can still replay ${changed === 1 ? "it" : "them"} later.` : "Nothing to set aside.";
  });
}

// Acting on a selection in the event list

const Filter = z.object({
  search: z.string().max(200).optional(),
  state: z.enum(Object.keys(STATE_FILTERS) as [keyof typeof STATE_FILTERS]).optional(),
  source: z.string().max(40).optional(),
  destinationId: Id.optional(),
  incidentId: Id.optional(),
  from: z.date().optional(),
  to: z.date().optional(),
});
/** Either the ticked rows, or everything the current filter matches. */
const Selection = z.union([z.object({ eventIds: Ids }), z.object({ filter: Filter })]);
export type Selection = z.infer<typeof Selection>;

export async function replaySelection(selection: Selection): Promise<ActionResult> {
  return act(async () => {
    const failed = await failedDeliveryIds(Selection.parse(selection));
    if (failed.length === 0) throw new Problem("None of these events need replaying.");
    const result = await replay(failed.slice(0, MOST_AT_ONCE), "selection", REQUESTED_BY);
    wakeWorker();
    return replayMessage(result);
  });
}

export async function sendSelectionTo(destinationId: string, selection: Selection): Promise<ActionResult> {
  return act(async () => {
    const chosen = Selection.parse(selection);
    const destination = await db.destination.findUnique({ where: { id: Id.parse(destinationId) } });
    if (!destination) throw new Problem("That destination no longer exists.");
    const eventIds = "eventIds" in chosen ? chosen.eventIds : await eventIdsMatching(chosen.filter, MOST_AT_ONCE);
    const { started, skipped } = await sendToDestination(eventIds, destination.id, REQUESTED_BY);
    wakeWorker();
    if (started === 0) return `${destination.name} already has all of these.`;
    return `Sending ${count(started, "event")} to ${destination.name}.${skipped ? ` It already had the other ${skipped === 1 ? "one" : number(skipped)}.` : ""}`;
  });
}

// Destinations

const seconds = (label: string, min: number, max: number) =>
  z.coerce.number(`${label} has to be a number.`).int(`${label} has to be a whole number.`)
    .min(min, `${label} has to be at least ${min}.`).max(max, `${label} can be at most ${max}.`);

const DestinationForm = z
  .object({
    name: z.string().trim().min(1, "Give it a name.").max(60, "Keep the name under 60 characters."),
    kind: z.enum(["http", "simulated"]),
    url: z.string().trim().max(2000),
    // May be empty: an app that has been retired gets nothing new but keeps its history.
    subscriptions: z.array(z.string().regex(SUBSCRIPTION_PATTERN, "Separate types with commas. A type can end in *, such as orders/*.")),
    maxAttempts: seconds("The number of tries", 1, 50),
    baseDelaySec: seconds("The first wait", 1, 3600),
    maxDelaySec: seconds("The longest wait", 1, 86_400),
    timeoutSec: seconds("The time limit", 1, 30),
    maxInFlight: seconds("The number of requests at once", 1, 50),
  })
  .refine((form) => form.maxDelaySec >= form.baseDelaySec, {
    path: ["maxDelaySec"],
    message: "The longest wait can’t be shorter than the first one.",
  });

export type DestinationFormState = { errors: Record<string, string> };

export async function saveDestination(id: string | null, _previous: DestinationFormState, data: FormData): Promise<DestinationFormState> {
  let savedId = "";
  let errors: Record<string, string> = {};

  const result = await act(async () => {
    // Everything is checked before answering, so nobody has to fix one field to hear about the next.
    const parsed = DestinationForm.safeParse({
      ...Object.fromEntries(data),
      subscriptions: data.getAll("subscriptions"),
    });
    for (const { path, message } of parsed.error?.issues ?? []) errors[String(path[0])] ??= message;
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const addressProblem = field("kind") === "http" && urlProblem(field("url"));
    if (addressProblem) errors.url = addressProblem;
    const taken = await db.destination.findFirst({ where: { name: field("name"), NOT: { id: id ?? "" } } });
    if (taken) errors.name = "Another destination already has this name.";
    if (!parsed.success || Object.keys(errors).length > 0) throw new Problem("Some fields need another look.");

    const { timeoutSec, kind, url, ...rest } = parsed.data;
    const values = { ...rest, kind, url: kind === "http" ? url : null, timeoutMs: timeoutSec * 1000 };
    const saved = id
      ? await db.destination.update({ where: { id: Id.parse(id) }, data: values })
      : await db.destination.create({ data: { id: newId("dst"), ...values } });
    savedId = saved.id;
    return "Saved.";
  });

  if (!result.ok) {
    if (Object.keys(errors).length === 0) errors = { form: result.message };
    return { errors };
  }
  redirect(`/destinations/${savedId}?saved=1`);
}

export async function setPaused(destinationId: string, paused: boolean): Promise<ActionResult> {
  return act(async () => {
    const { name } = await db.destination.update({
      where: { id: Id.parse(destinationId) },
      data: { pausedAt: paused ? new Date() : null },
    });
    if (!paused) wakeWorker();
    return paused ? `${name} is paused. New events for it are kept until you resume.` : `${name} is receiving events again.`;
  });
}

export async function applyRetryPreset(destinationId: string, preset: keyof typeof RETRY_PRESETS): Promise<ActionResult> {
  return act(async () => {
    const { name } = await db.destination.update({
      where: { id: Id.parse(destinationId) },
      data: RETRY_PRESETS[z.enum(["quick", "standard", "patient"]).parse(preset)],
    });
    return `${name} now keeps trying for longer.`;
  });
}

// The sandbox

const Behaviour = z.object({
  mode: z.enum(["success", "fail", "slow"]),
  status: z.number().int().min(400).max(599),
  delayMs: z.number().int().min(500).max(30_000),
});

export async function setBehaviour(destinationId: string, behaviour: z.infer<typeof Behaviour>): Promise<ActionResult> {
  return act(async () => {
    const { mode, status, delayMs } = Behaviour.parse(behaviour);
    const { name } = await db.destination.update({
      where: { id: Id.parse(destinationId), kind: "simulated" },
      data: { simulatedMode: mode, simulatedStatus: status, simulatedDelayMs: delayMs },
    });
    const now = { success: "accepts everything", fail: `answers every request with ${status}`, slow: `takes ${delayMs / 1000} seconds to answer` };
    return `${name} now ${now[mode]}.`;
  });
}

/** Lets the sandbox act as a provider when Relay is set to check signatures. One set of headers per body. */
export async function signSamples(source: string, bodies: string[]): Promise<Record<string, string>[]> {
  let signed: Record<string, string>[] = bodies.map(() => ({}));
  await act(async () => {
    const provider = providerOf(source);
    const secret = provider && env()[provider.secretName];
    if (secret) signed = bodies.map((body) => provider.sign(secret, body));
    return "";
  });
  return signed;
}

export async function resetDemoData(): Promise<ActionResult> {
  return act(async () => {
    if (!env().DEMO_MODE) throw new Problem("This only works in the demo.");
    await resetDemo();
    return "The demo is back to how it started.";
  });
}

// Signing in

export async function signIn(_previous: string | null, data: FormData): Promise<string | null> {
  const password = env().RELAY_PASSWORD;
  if (password && !isPassword(String(data.get("password") ?? ""), password)) {
    // Slows down guessing without needing to count attempts.
    await new Promise((resolve) => setTimeout(resolve, 800));
    return "That password isn’t right.";
  }
  if (password) {
    (await cookies()).set(SESSION_COOKIE, newSession(password), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_SECONDS,
    });
  }
  redirect("/");
}
