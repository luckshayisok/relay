"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { signSamples } from "@/app/actions";
import { list, millis } from "@/lib/format";
import { makeSample, type Sample, SAMPLE_TYPES, type SampleSource } from "@/lib/samples";
import { type Draft, jsonProblem, sendSample, withNewIds } from "@/lib/send-sample";
import { wants } from "@/lib/subscriptions";
import { Button } from "@/ui/button";
import { fieldClass, Select } from "@/ui/field";
import { Batch, type BatchResult } from "./batch";

const SOURCES: { value: SampleSource; label: string }[] = [
  { value: "stripe", label: "Stripe" },
  { value: "shopify", label: "Shopify" },
  { value: "github", label: "GitHub" },
];
const BATCH_SIZE = 100;
const AT_ONCE = 20;

const toDraft = ({ source, type, body, headers }: Sample): Draft => ({ source, type, headers, body: JSON.stringify(body, null, 2) });

type Props = {
  firstSample: Sample;
  /** Services whose signatures Relay checks, so the sandbox has to sign what it sends. */
  signedSources: string[];
  listeners: { name: string; subscriptions: string[] }[];
  behaviours: ReactNode;
  /** The journey of the event that was sent last, drawn by the server. */
  watching: ReactNode;
};

export function Sender({ firstSample, signedSources, listeners, behaviours, watching }: Props) {
  const router = useRouter();
  const result = useRef<HTMLElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(() => toDraft(firstSample));
  const [sentLast, setSentLast] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<"one" | "again" | "many" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [batch, setBatch] = useState<BatchResult | null>(null);

  const { source } = draft;
  const problem = jsonProblem(draft.body);
  // Stripe names the type inside the payload. The others put it in a header.
  const type = source === "stripe" && !problem ? String(JSON.parse(draft.body).type ?? "unknown") : draft.type;
  const receivers = listeners.filter(({ subscriptions }) => wants(subscriptions, source, type)).map(({ name }) => name);

  const sign = async (drafts: Draft[]) => (signedSources.includes(source) ? signSamples(source, drafts.map(({ body }) => body)) : []);
  // On a phone the result is below the editor, out of sight. That section is always a
  // screen high there, so it can be scrolled to before its content has arrived.
  const showResult = () => window.innerWidth < 1024 && result.current?.scrollIntoView({ behavior: "smooth" });

  async function sendOne(what: Draft, how: "one" | "again") {
    if (jsonProblem(what.body)) return editor.current?.focus();
    setBusy(how);
    const sent = await sendSample(what, (await sign([what]))[0]);
    setBusy(null);
    if (!sent.ok) return setNote({ ok: false, text: sent.error });

    setBatch(null);
    setNote({
      ok: true,
      text: sent.duplicate
        ? "Relay already had this one, so it said yes and didn’t deliver it again."
        : `Relay recorded it and answered in ${millis(sent.ms)}.`,
    });
    setSentLast(what);
    if (how === "one") setDraft(withNewIds(what));
    router.replace(`/sandbox?event=${sent.id}`, { scroll: false });
    router.refresh();
    showResult();
  }

  async function sendMany() {
    setBusy("many");
    setNote(null);
    const drafts = Array.from({ length: BATCH_SIZE }, () => toDraft(makeSample(source, draft.type)));
    const signatures = await sign(drafts);
    const sent: BatchResult["sent"] = [];
    const started = performance.now();
    const report = (done: boolean) => setBatch({ size: BATCH_SIZE, sent: [...sent], tookMs: done ? performance.now() - started : null });

    report(false);
    showResult();
    let next = 0;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next < drafts.length) {
          const i = next++;
          sent.push(await sendSample(drafts[i], signatures[i]));
          report(false);
        }
      }),
    );
    report(true);
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="grid grid-cols-1 items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-10">
        <section aria-labelledby="step-apps">
          <StepHeading id="step-apps" number={1}>Choose how each app behaves</StepHeading>
          {behaviours}
        </section>

        <section aria-labelledby="step-send">
          <StepHeading id="step-send" number={2}>Send something</StepHeading>
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label="Service"
              value={source}
              onChange={(event) => {
                const next = event.target.value as SampleSource;
                setDraft(toDraft(makeSample(next, SAMPLE_TYPES[next][0])));
              }}
            >
              {SOURCES.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
            <Select aria-label="Type" value={draft.type} onChange={(event) => setDraft(toDraft(makeSample(source, event.target.value)))} className="flex-1 sm:flex-none">
              {SAMPLE_TYPES[source].map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </Select>
          </div>
          <p className={`mt-2 text-sm ${problem ? "text-warning-text" : "text-soft"}`} id="payload-note">
            {problem ??
              (receivers.length > 0
                ? `Goes to ${list(receivers)}.`
                : "No app asks for this type, so Relay will record it and deliver it nowhere.")}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button look="primary" disabled={busy !== null || problem !== null} onPress={() => sendOne(draft, "one")}>
              {busy === "one" ? "Sending…" : "Send event"}
            </Button>
            <Button disabled={busy !== null} onPress={sendMany}>
              {busy === "many" ? "Sending…" : `Send ${BATCH_SIZE} different ones`}
            </Button>
            {sentLast && (
              <Button disabled={busy !== null} onPress={() => sendOne(sentLast, "again")}>
                {busy === "again" ? "Sending…" : "Send the last one again"}
              </Button>
            )}
          </div>
          <p role="status" className={`mt-2 min-h-5 text-sm ${note && !note.ok ? "text-warning-text" : ""}`}>{note?.text}</p>

          <div className="mt-3 mb-1.5 flex items-baseline justify-between gap-4 text-sm">
            <label htmlFor="payload" className="text-soft">Payload, which you can change</label>
            <button
              type="button"
              onClick={() => setDraft(toDraft(makeSample(source, draft.type)))}
              className="text-action underline underline-offset-4"
            >
              Another example
            </button>
          </div>
          <textarea
            id="payload"
            ref={editor}
            value={draft.body}
            onChange={(event) => setDraft({ ...draft, body: event.target.value })}
            spellCheck={false}
            aria-invalid={problem ? true : undefined}
            aria-describedby="payload-note"
            className={`${fieldClass} block h-72! w-full resize-y py-2 font-mono leading-5.5 sm:h-80!`}
          />
        </section>
      </div>

      <section ref={result} aria-labelledby="step-watch" className="scroll-mt-4 max-lg:min-h-dvh lg:sticky lg:top-6">
        <StepHeading id="step-watch" number={3}>Watch what happens</StepHeading>
        {batch ? (
          <Batch result={batch} onGone={() => setBatch(null)} />
        ) : (
          watching || <p className="border-t border-rule py-6 text-soft">Send an event and every step it takes shows up here as it happens.</p>
        )}
      </section>
    </div>
  );
}

const StepHeading = ({ id, number, children }: { id: string; number: number; children: string }) => (
  <h2 id={id} className="mb-3 flex items-center gap-3 text-lg">
    <span aria-hidden className="flex size-6 items-center justify-center rounded-sm border border-control text-sm">{number}</span>
    {children}
  </h2>
);
