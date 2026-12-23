/** `npm run dev`: the database, the web app and the worker, with nothing to set up. */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { devDatabase, localPostgres, migrate, urlFor } from "./postgres";

const DIRECTORY = ".data/postgres";

if (existsSync(".env")) process.loadEnvFile(".env");
const port = process.env.PORT ?? "3000";

let postgres: ReturnType<typeof localPostgres> | undefined;
if (!process.env.DATABASE_URL) {
  const database = devDatabase();
  postgres = localPostgres({ directory: DIRECTORY, port: database.port, keepData: true });
  const isNew = !existsSync(`${DIRECTORY}/PG_VERSION`);
  if (isNew) {
    console.log("Setting up a local Postgres. This happens once and takes a few seconds.");
    await postgres.initialise();
  }
  await postgres.start();
  if (isNew) await postgres.createDatabase(database.name);
  process.env.DATABASE_URL = urlFor(database.port, database.name);

  // Only for the database made here. One of your own is yours to migrate and fill.
  await migrate(process.env.DATABASE_URL);
  process.env.DEMO_MODE ??= "true";
}
process.env.ALLOW_PRIVATE_DESTINATIONS ??= "true";

const { db } = await import("../src/server/db");
if (process.env.DEMO_MODE === "true" && (await db.destination.count()) === 0) {
  await (await import("../src/server/demo")).resetDemo();
}
await db.$disconnect();

const start = (...args: string[]) => spawn(process.execPath, args, { stdio: "inherit" });

// Only reachable from this computer, because this setup has no password.
const web = start("node_modules/next/dist/bin/next", "dev", "--port", port, "--hostname", "localhost");
let worker = startWorker();

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  web.kill();
  worker.kill();
  await postgres?.stop();
  process.exit();
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop);
web.on("exit", stop);

function startWorker(): ChildProcess {
  const child = start("--import", "tsx", "src/worker.ts");
  child.on("exit", () => {
    if (child === worker && !stopping) console.error("The worker stopped. It starts again when you save a file in src.");
  });
  return child;
}

// Next.js picks up changes by itself. The worker is an ordinary process, so it is
// killed and started again. That is safe at any moment, which is rather the point.
let restart: ReturnType<typeof setTimeout> | undefined;
watch("src", { recursive: true }, (_, file) => {
  if (!file || /^(app|ui)\b/.test(file)) return;
  clearTimeout(restart);
  restart = setTimeout(() => {
    const previous = worker;
    worker = startWorker();
    previous.kill();
  }, 300);
});
