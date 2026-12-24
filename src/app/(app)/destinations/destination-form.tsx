"use client";

import { type FormEvent, type ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import { type DestinationFormState, saveDestination } from "@/app/actions";
import { presetOf, type PresetName, RETRY_PRESETS, type RetryPolicy } from "@/lib/retry";
import { RELAY_SOURCE } from "@/lib/subscriptions";
import { Button, ButtonLink } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { Schedule } from "@/ui/schedule";

export type DestinationValues = RetryPolicy & {
  id: string | null;
  name: string;
  kind: "http" | "simulated";
  url: string;
  subscriptions: string[];
  timeoutSec: number;
  maxInFlight: number;
};

const PRESETS: Record<PresetName, { title: string; body: string }> = {
  quick: { title: "Quick", body: "For things that are useless when late. Lasts through a restart, not through an outage." },
  standard: { title: "Standard", body: "Right for most apps. Lasts through an outage of a few hours." },
  patient: { title: "Patient", body: "For apps nobody watches at night. Lasts through two days." },
};

export function DestinationForm({ values, sources }: { values: DestinationValues; sources: { value: string; label: string }[] }) {
  const [state, save, saving] = useActionState<DestinationFormState, FormData>(saveDestination.bind(null, values.id), { errors: {} });
  const form = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState(values.kind);
  const [policy, setPolicy] = useState<RetryPolicy>(values);
  const [custom, setCustom] = useState(presetOf(values) === null);
  const preset = custom ? null : presetOf(policy);
  const { errors } = state;

  useEffect(() => {
    if (Object.keys(errors).length > 0) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [errors]);

  // `action={save}` alone would empty the fields after a failed save. So that one is
  // only for a form that is sent before the page's script has started.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => save(data));
  }

  const policyField = (name: keyof RetryPolicy, label: string, unit: string) => (
    <Field label={label} error={errors[name]}>
      {(field) => (
        <span className="flex items-center gap-2">
          <Input
            {...field}
            type="number"
            min={1}
            value={policy[name] || ""}
            onChange={(event) => setPolicy({ ...policy, [name]: Number(event.target.value) })}
            className="w-24"
          />
          <span className="text-sm text-soft">{unit}</span>
        </span>
      )}
    </Field>
  );

  return (
    <form ref={form} action={save} onSubmit={submit} noValidate className="max-w-2xl space-y-9">
      <Field label="Name" hint="What your team calls it." error={errors.name}>
        {(field) => <Input {...field} name="name" defaultValue={values.name} autoComplete="off" className="w-full sm:max-w-sm" />}
      </Field>

      <Group title="Where it is">
        <Choice name="kind" value="http" checked={kind === "http"} onChange={() => setKind("http")} title="A real app">
          Relay sends each event to its address as a POST request.
        </Choice>
        <Choice name="kind" value="simulated" checked={kind === "simulated"} onChange={() => setKind("simulated")} title="A simulated app">
          Lives inside Relay, for trying things out. You choose in the sandbox whether it accepts, fails or answers slowly.
        </Choice>
        {kind === "http" ? (
          <Field label="Address" error={errors.url}>
            {(field) => (
              <Input {...field} name="url" type="url" inputMode="url" defaultValue={values.url} placeholder="https://store.example.com/webhooks" autoComplete="off" spellCheck={false} className="w-full" />
            )}
          </Field>
        ) : (
          <input type="hidden" name="url" value="" />
        )}
      </Group>

      <Group title="What it should receive" error={errors.subscriptions}>
        <Subscriptions initial={values.subscriptions} sources={sources} />
      </Group>

      <Group title="If it fails" hint="Relay waits a little longer after each failed try, then stops and tells you.">
        {(Object.keys(PRESETS) as PresetName[]).map((name) => (
          <Choice
            key={name}
            name="preset"
            value={name}
            checked={preset === name}
            onChange={() => {
              setCustom(false);
              setPolicy(RETRY_PRESETS[name]);
            }}
            title={PRESETS[name].title}
          >
            {PRESETS[name].body}
          </Choice>
        ))}
        <Choice name="preset" value="custom" checked={custom} onChange={() => setCustom(true)} title="Custom">
          Set the numbers yourself.
        </Choice>
        {custom && (
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            {policyField("maxAttempts", "Tries", "in total")}
            {policyField("baseDelaySec", "First wait", "seconds")}
            {policyField("maxDelaySec", "Longest wait", "seconds")}
          </div>
        )}
        <input type="hidden" name="maxAttempts" value={policy.maxAttempts} />
        <input type="hidden" name="baseDelaySec" value={policy.baseDelaySec} />
        <input type="hidden" name="maxDelaySec" value={policy.maxDelaySec} />
        <div className="border-l-2 border-rule pl-4 text-sm">
          {policy.maxAttempts >= 1 && policy.maxAttempts <= 50 ? <Schedule policy={policy} /> : "Between 1 and 50 tries are possible."}
        </div>
      </Group>

      <Group title="Limits" hint="These protect the app from Relay, and Relay from a slow app.">
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <Field label="Time to answer" error={errors.timeoutSec}>
            {(field) => (
              <span className="flex items-center gap-2">
                <Input {...field} name="timeoutSec" type="number" min={1} max={30} defaultValue={values.timeoutSec} className="w-20" />
                <span className="text-sm text-soft">seconds</span>
              </span>
            )}
          </Field>
          <Field label="Requests at once" error={errors.maxInFlight}>
            {(field) => <Input {...field} name="maxInFlight" type="number" min={1} max={50} defaultValue={values.maxInFlight} className="w-20" />}
          </Field>
        </div>
      </Group>

      {errors.form && <p role="alert" className="text-warning-text">{errors.form}</p>}
      <div className="flex gap-3">
        <Button look="primary" disabled={saving}>
          {saving ? "Saving…" : values.id ? "Save changes" : "Add destination"}
        </Button>
        <ButtonLink href={values.id ? `/destinations/${values.id}` : "/destinations"}>Cancel</ButtonLink>
      </div>
    </form>
  );
}

type Wanted = "nothing" | "everything" | "some";

/** Turns rules such as `shopify:orders/*` into a choice per service, and back. */
function Subscriptions({ initial, sources }: { initial: string[]; sources: { value: string; label: string }[] }) {
  const [all, setAll] = useState(initial.includes("*"));
  return (
    <>
      <Choice name="scope" value="all" checked={all} onChange={() => setAll(true)} title="Everything">
        From every service, including ones you connect later.
      </Choice>
      <Choice name="scope" value="some" checked={!all} onChange={() => setAll(false)} title="Only some events">
        Choose for each service.
      </Choice>
      {all ? (
        <input type="hidden" name="subscriptions" value="*" />
      ) : (
        <ul className="divide-y divide-rule border-y border-rule">
          {sources.map(({ value, label }) => (
            <SourceChoice key={value} source={value} label={label} types={initial.filter((rule) => rule.startsWith(`${value}:`)).map((rule) => rule.slice(value.length + 1))} />
          ))}
        </ul>
      )}
    </>
  );
}

function SourceChoice({ source, label, types }: { source: string; label: string; types: string[] }) {
  const [wanted, setWanted] = useState<Wanted>(types.length === 0 ? "nothing" : types.includes("*") ? "everything" : "some");
  const [some, setSome] = useState(types.filter((type) => type !== "*").join(", "));
  const chosen = wanted === "everything" ? ["*"] : wanted === "some" ? some.split(",").map((type) => type.trim()).filter(Boolean) : [];
  const alerts = source === RELAY_SOURCE;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="w-36">{alerts ? "Alerts from Relay" : label}</span>
      <Select aria-label={`From ${label}`} value={wanted} onChange={(event) => setWanted(event.target.value as Wanted)}>
        <option value="nothing">Nothing</option>
        <option value="everything">Everything</option>
        {!alerts && <option value="some">Only these types</option>}
      </Select>
      {wanted === "some" && (
        <Input
          aria-label={`Types from ${label}, separated by commas`}
          value={some}
          onChange={(event) => setSome(event.target.value)}
          placeholder="orders/paid, orders/*"
          spellCheck={false}
          className="min-w-52 flex-1"
        />
      )}
      {alerts && <span className="flex-1 basis-60 text-sm text-soft">Sent when Relay stops retrying something. Point this at your team’s chat.</span>}
      {chosen.map((type) => (
        <input key={type} type="hidden" name="subscriptions" value={`${source}:${type}`} />
      ))}
    </li>
  );
}

function Group({ title, hint, error, children }: { title: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-lg">{title}</legend>
      {hint && <p className="-mt-1 text-sm text-soft">{hint}</p>}
      {children}
      {error && <p role="alert" className="text-sm text-warning-text">{error}</p>}
    </fieldset>
  );
}

type ChoiceProps = { name: string; value: string; checked: boolean; onChange: () => void; title: string; children: ReactNode };

const Choice = ({ name, value, checked, onChange, title, children }: ChoiceProps) => (
  <label className="grid cursor-pointer grid-cols-[1.75rem_minmax(0,1fr)]">
    <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-1 size-4 accent-action" />
    <span>
      {title}
      <span className="block text-sm text-soft">{children}</span>
    </span>
  </label>
);

type FieldAttributes = { id: string; "aria-invalid"?: true; "aria-describedby"?: string };

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (field: FieldAttributes) => ReactNode }) {
  const id = `field-${label.toLowerCase().replaceAll(" ", "-")}`;
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block">{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })}
      {hint && <p id={`${id}-hint`} className="text-sm text-soft">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-sm text-warning-text">{error}</p>}
    </div>
  );
}
