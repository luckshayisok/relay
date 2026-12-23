import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const LOGIN = "postgres";

export const urlFor = (port: number, database: string) => `postgresql://${LOGIN}:${LOGIN}@127.0.0.1:${port}/${database}`;

/** The database `npm run dev` starts when DATABASE_URL isn't set. */
export const devDatabase = () => ({ port: Number(process.env.LOCAL_POSTGRES_PORT ?? 54329), name: "relay" });

/**
 * A real Postgres that comes with `npm install`, so nobody has to set one up.
 * Only for development and tests.
 */
export function localPostgres(options: { directory: string; port: number; keepData: boolean; flags?: string[] }) {
  return new EmbeddedPostgres({
    databaseDir: options.directory,
    port: options.port,
    user: LOGIN,
    password: LOGIN,
    persistent: options.keepData,
    // Without these the encoding follows the computer's language settings, and on
    // Windows that isn't UTF-8.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // Only the address `urlFor` uses. Given more than one, Postgres starts even if
    // something else has the port on one of them, and we'd be talking to that.
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "timezone=UTC", ...(options.flags ?? [])],
    onLog: () => {},
    onError: (message) => {
      if (message) console.error(String(message).trim());
    },
  });
}

export async function migrate(databaseUrl: string): Promise<void> {
  await promisify(execFile)(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    // Both are set, so nothing in a .env file can point this at another database.
    env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  });
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

const MIGRATIONS = "prisma/migrations";
const TEMPLATE = "relay_template";
// The data is thrown away afterwards, so don't wait for the disk.
const THROWAWAY = ["-c", "fsync=off", "-c", "max_connections=300"];

/** Another program can take a free port before Postgres does, so this tries a few. */
async function startThrowaway(directory: string) {
  for (let triesLeft = 4; triesLeft > 0; triesLeft--) {
    const port = await freePort();
    const postgres = localPostgres({ directory, port, keepData: true, flags: THROWAWAY });
    const started = await postgres.start().then(() => true, () => false);
    if (started) return { port, postgres };
  }
  throw new Error(`Postgres didn't start in ${directory}. Any message above this one is from Postgres itself.`);
}

/** A Postgres that disappears when you stop it, for tests. */
export async function temporaryPostgres() {
  const directory = await mkdtemp(join(tmpdir(), "relay-test-"));
  await cp(await preparedCluster(), directory, { recursive: true });
  const { port, postgres } = await startThrowaway(directory);
  return {
    port,
    stop: async () => {
      await postgres.stop();
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** Returns the address of a fresh copy of the migrated database. */
export async function copyDatabase(port: number): Promise<string> {
  const name = `relay_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: urlFor(port, "postgres") });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE}`);
  await admin.end();
  return urlFor(port, name);
}

/**
 * Setting up a Postgres cluster and migrating it takes about ten seconds, so it is
 * done once and kept until the migrations change.
 */
async function preparedCluster(): Promise<string> {
  const hash = createHash("sha256");
  for (const file of (await readdir(MIGRATIONS, { recursive: true })).filter((name) => name.endsWith(".sql")).sort()) {
    hash.update(await readFile(join(MIGRATIONS, file)));
  }
  const ready = join(".data", `test-cluster-${hash.digest("hex").slice(0, 12)}`);
  if (existsSync(ready)) return ready;

  // Built elsewhere and moved into place at the end, so an interrupted run
  // doesn't leave a half-made cluster behind.
  const directory = `${ready}-${process.pid}`;
  let running: Awaited<ReturnType<typeof startThrowaway>> | undefined;
  try {
    await localPostgres({ directory, port: 0, keepData: true }).initialise();
    running = await startThrowaway(directory);
    await running.postgres.createDatabase(TEMPLATE);
    await migrate(urlFor(running.port, TEMPLATE));
    await running.postgres.stop();
  } catch (error) {
    await running?.postgres.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
  await rename(directory, ready);
  return ready;
}
