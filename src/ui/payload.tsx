import { number } from "@/lib/format";
import { type JsonToken, layOutJson } from "@/lib/json";

const LOOKS: Record<JsonToken["kind"], string> = {
  key: "text-soft",
  string: "text-ink",
  number: "text-action",
  word: "text-action italic",
  punctuation: "text-control",
};

const MOST_LINES = 1500;

/** JSON as it arrived, laid out so it can be read. */
export function Payload({ raw }: { raw: string }) {
  const lines = layOutJson(raw);
  return (
    <>
      <pre className="font-mono text-sm leading-5.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {lines.slice(0, MOST_LINES).map(({ depth, tokens }, i) => (
          // A long value wraps under itself, not back to the edge.
          <span key={i} className="block -indent-[2ch]" style={{ paddingLeft: `${depth * 2 + 2}ch` }}>
            {tokens.map(({ kind, text }, j) => (
              <span key={j} className={LOOKS[kind]}>{text}</span>
            ))}
          </span>
        ))}
      </pre>
      {lines.length > MOST_LINES && (
        <p className="mt-3 text-sm text-soft">
          These are the first {number(MOST_LINES)} of {number(lines.length)} lines. Copying takes all of them.
        </p>
      )}
    </>
  );
}

/** What an app wrote back. Often JSON, sometimes a page of HTML, and sometimes nothing. */
export function ResponseBody({ body }: { body: string | null }) {
  if (!body) return <p className="text-sm text-soft">The response had no body.</p>;
  return (
    <div className="max-h-60 overflow-auto rounded-sm border border-rule bg-well px-3 py-2" tabIndex={0} role="group" aria-label="Response body">
      {/^\s*[[{]/.test(body) ? (
        <Payload raw={body} />
      ) : (
        <pre className="font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</pre>
      )}
    </div>
  );
}

export function HeaderList({ headers }: { headers: unknown }) {
  const entries = Object.entries((headers ?? {}) as Record<string, string>);
  if (entries.length === 0) return <p className="text-sm text-soft">None were kept.</p>;
  return (
    <dl className="font-mono text-sm">
      {entries.map(([name, value]) => (
        <div key={name} className="grid grid-cols-1 gap-x-3 py-0.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <dt className="text-soft [overflow-wrap:anywhere]">{name}</dt>
          <dd className="max-sm:pl-3 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
