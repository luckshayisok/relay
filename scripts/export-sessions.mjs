/**
 * `npm run ai:export`: copies this project's AI sessions into ai/sessions.
 *
 * Kept word for word: what the person and the AI said, every tool call and every
 * result, wrong turns included. There is a short version next to each raw file,
 * because GitHub doesn't show files this large.
 *
 * Left out: the app's own bookkeeping, which has account ids and the person's
 * connected services in it, the second copy it keeps of every screenshot, and the
 * encrypted form of the AI's thinking, because nobody can check what is in it.
 *
 * Replaced: e-mail addresses, the names of the person and their computer account,
 * ids in the project's path, this computer's network address, and anything that looks
 * like a key. A script can't know what else is personal, so tell it:
 * `npm run ai:export -- --remove "some words"`.
 */
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces, userInfo } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    remove: { type: "string", multiple: true, default: [] },
    // Claude Code names the folder after the project's path. If you moved the project, pass the old folder.
    from: { type: "string", default: join(homedir(), ".claude", "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-")) },
  },
});
const OUT = "ai/sessions";

const literally = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
/** Finds a name even if it was cut off, as in a search for half of it. */
const beginningOf = (name) => new RegExp(`${literally(name.slice(0, 6)).source}\\p{L}*`, "giu");

function ownName() {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}
const fullName = ownName();
const ownAddresses = Object.values(networkInterfaces()).flat().filter((address) => !address.internal).map(({ address }) => address);

// The Claude app keeps a session that has no folder of its own under two long ids. Tools
// wrap and shorten paths, so the pieces of an id have to go as well.
const pathIds = `${process.cwd()} ${options.from}`.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];
const idPieces = pathIds.flatMap((id) => [id, id.slice(0, 8), id.slice(9, 18), id.slice(24)]);

const PERSONAL = [
  [/[\w.+-]+@(?!(?:[\w-]+\.)*example\.\w+|anthropic\.com)(?:[\w-]+\.)+[a-z]{2,}/gi, "[e-mail removed]"],
  ...[fullName, ...options.remove].filter(Boolean).map((text) => [literally(text), "[removed]"]),
  // People and paths use the parts of a name separately.
  ...fullName.split(/\s+/).filter((part) => part.length > 2).map((part) => [beginningOf(part), "[removed]"]),
  [literally(userInfo().username), "me"],
  ...idPieces.map((piece) => [literally(piece), "[id removed]"]),
  ...ownAddresses.map((address) => [literally(address), "[local address]"]),
];
const REPLACEMENTS = [
  ...PERSONAL,
  // Each connected service has an id that belongs to the account.
  [/mcp__[0-9a-f]{8}-[0-9a-f-]{27}__/g, "mcp__service__"],
  [/\b(?:gh[pousr]_|github_pat_|sk-|[sr]k_live_|xox[abprs]-|AKIA|AIza)[\w-]{12,}/g, "[key removed]"],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+/g, "[token removed]"],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@(?!127\.|localhost|\$)(?=[\w-]+\.)/g, "$1[password removed]@"],
];

const clean = (text) => REPLACEMENTS.reduce((result, [pattern, instead]) => result.replace(pattern, instead), text);

const pictures = new Set();

/** Works on the parsed values, so a replacement can't break the JSON around it. */
function cleanAll(value) {
  if (pictures.has(value)) return "[the same picture as above]";
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map(cleanAll);
  if (value === null || typeof value !== "object") return value;
  if (value.type === "base64" && !pictures.has(value.data)) {
    pictures.add(value.data);
    return value;
  }
  if (value.type === "thinking") return { ...value, thinking: clean(value.thinking), signature: "[encrypted, left out]" };
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, cleanAll(inner)]));
}

const isConversation = ({ type, attachment }) =>
  ["user", "assistant", "system"].includes(type) || (type === "attachment" && attachment?.type === "queued_command");

/** One line per tool call: what it was for, not what came back. */
function describeCall({ name, input }) {
  const about = input.description ?? input.file_path ?? input.query ?? input.url ?? input.skill ?? input.intro
    ?? input.actions?.map((action) => [action.name, action.input?.action, action.input?.url].filter(Boolean).join(" ")).join(", ")
    ?? input.command ?? "";
  return `- ${name.replace(/^mcp__\w+?__/, "")}: ${String(about).replace(/\s+/g, " ").slice(0, 220)}`;
}

function readable(records) {
  const lines = [];
  const add = (block) => {
    // Calls belong together in one list, everything else is a paragraph.
    const joins = block.startsWith("- ") && lines.at(-1)?.startsWith("- ");
    lines.push(...(joins ? [block] : ["", block]));
  };
  for (const { type, message, timestamp, isMeta, isCompactSummary } of records) {
    if ((type !== "user" && type !== "assistant") || isMeta) continue;
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    for (const block of blocks) {
      if (block.type === "tool_use") add(describeCall(block));
      if (block.type !== "text") continue;
      // The app adds notes for the AI to what a person types. Those are only in the raw file.
      const text = block.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
      if (!text) continue;
      if (isCompactSummary) add(`<details><summary>The session got too long here. The AI continued from this summary.</summary>\n\n${text}\n\n</details>`);
      else if (type === "user") add(`## Person, ${timestamp.slice(0, 16).replace("T", " ")} UTC\n\n${text}`);
      else add(text);
    }
  }
  return `# A session with the AI, in short\n\nThe raw file next to this one also has every result and screenshot.\n${lines.join("\n")}\n`;
}

const files = (await readdir(options.from)).filter((name) => name.endsWith(".jsonl"));
if (files.length === 0) throw new Error(`There are no sessions in ${options.from}.`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const file of files) {
  const lines = (await readFile(join(options.from, file), "utf8")).split("\n").filter(Boolean);
  const records = lines.map((line) => JSON.parse(line)).filter(isConversation).map(cleanAll);
  const name = `${records.find(({ timestamp }) => timestamp).timestamp.slice(0, 10)}-${file.slice(0, 8)}`;
  const raw = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
  const short = readable(records);

  const withoutImages = raw.replace(/"data":"[A-Za-z0-9+/=]{200,}"/g, "") + short;
  const missed = PERSONAL.flatMap(([pattern]) => withoutImages.match(pattern) ?? []);
  if (missed.length > 0) throw new Error(`${file} still has ${missed.length} personal details in it. Nothing more was written.`);

  await writeFile(join(OUT, `${name}.jsonl`), raw);
  await writeFile(join(OUT, `${name}.md`), short);
  console.log(`${name}: ${records.length} of ${lines.length} lines, ${(raw.length / 1e6).toFixed(1)} MB, short version ${Math.round(short.length / 1000)} kB`);
}
