export type JsonToken = { kind: "key" | "string" | "number" | "word" | "punctuation"; text: string };
export type JsonLine = { depth: number; tokens: JsonToken[] };

const PIECES = /"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g;
const opens = (piece?: string) => piece === "{" || piece === "[";
const closes = (piece?: string) => piece === "}" || piece === "]";

/**
 * Spreads JSON over indented lines without changing any of its values.
 *
 * Parsing it and printing it again would be shorter, but that rounds long numbers.
 * Shopify's ids are long enough, and a wrong id is worse than an ugly one.
 */
export function layOutJson(raw: string): JsonLine[] {
  const pieces = raw.match(PIECES) ?? [];
  const lines: JsonLine[] = [{ depth: 0, tokens: [] }];
  let depth = 0;
  const newLine = () => lines.push({ depth, tokens: [] });

  pieces.forEach((piece, i) => {
    const add = (kind: JsonToken["kind"], text = piece) => lines.at(-1)!.tokens.push({ kind, text });
    const before = pieces[i - 1];
    const after = pieces[i + 1];

    if (opens(piece)) {
      add("punctuation");
      // An empty object or list stays on one line.
      if (closes(after)) return;
      depth++;
      newLine();
    } else if (closes(piece)) {
      if (!opens(before)) {
        depth--;
        newLine();
      }
      add("punctuation");
    } else if (piece === ",") {
      add("punctuation");
      newLine();
    } else if (piece === ":") {
      add("punctuation", ": ");
    } else if (piece.startsWith('"')) {
      add(after === ":" ? "key" : "string");
    } else {
      add(/^[-\d]/.test(piece) ? "number" : "word");
    }
  });
  return lines;
}
