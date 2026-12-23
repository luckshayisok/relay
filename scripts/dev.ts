/** `npm run dev`: the database, the web app and the worker, with nothing to set up. */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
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
}
process.env.DEMO_MODE ??= "true";
process.env.ALLOW_PRIVATE_DESTINATIONS ??= "true";
await migrate(process.env.DATABASE_URL!);

const { db } = await import("../src/server/db");
if (process.env.DEMO_MODE === "true" && (await db.destination.count()) === 0) {
  await (await import("../src/server/demo")).resetDemo();
}
await db.$disconnect();

const children: ChildProcess[] = [
  // Only reachable from this computer, because this setup has no password.
  spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--port", port, "--hostname", "localhost"], { stdio: "inherit" }),
  spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], { stdio: "inherit" }),
];

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  await postgres?.stop();
  process.exit();
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop);
for (const child of children) child.on("exit", stop);
