import type { SampleSource } from "./samples";

/** What the sandbox is about to send: exactly these characters, with exactly these headers. */
export type Draft = { source: SampleSource; type: string; body: string; headers: Record<string, string> };

export type Sent =
  | { ok: true; id: string; duplicate: boolean; ms: number }
  | { ok: false; error: string; ms: number };

/** Posts to the same address a provider would, from the browser. */
export async function sendSample({ source, body, headers }: Draft, signature: Record<string, string> = {}): Promise<Sent> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  try {
    const response = await fetch(`/ingest/${source}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers, ...signature },
      body,
    });
    const answer = await response.json();
    if (!response.ok) return { ok: false, error: answer.error ?? `Relay answered ${response.status}.`, ms: ms() };
    return { ok: true, id: answer.id, duplicate: answer.duplicate, ms: ms() };
  } catch {
    return { ok: false, error: "The request didn’t reach Relay. Check your connection.", ms: ms() };
  }
}

/** Gives a draft new ids, so that sending it counts as a new event and not as a repeat. */
export function withNewIds(draft: Draft): Draft {
  const headers = Object.fromEntries(
    Object.entries(draft.headers).map(([name, value]) => [name, /webhook-id|event-id|delivery/.test(name) ? crypto.randomUUID() : value]),
  );
  const newId = `evt_1${crypto.randomUUID().replaceAll("-", "").slice(0, 23)}`;
  const body = draft.source === "stripe" ? draft.body.replace(/"evt_\w+"/, `"${newId}"`) : draft.body;
  return { ...draft, headers, body };
}

/** Where the JSON goes wrong, in words. Null if it's fine. */
export function jsonProblem(body: string): string | null {
  if (!body.trim()) return "Write some JSON first.";
  try {
    const value = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? null : "It has to be a JSON object, in { }.";
  } catch (error) {
    // Every browser words this differently, and Safari doesn't say where it is.
    const line = /line (\d+)/.exec(String(error))?.[1];
    if (line) return `This isn’t valid JSON yet. Look near line ${line}.`;
    return /end of|EOF/.test(String(error)) ? "This isn’t valid JSON yet. It stops too early." : "This isn’t valid JSON yet.";
  }
}
