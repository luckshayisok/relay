import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { freePort, localPostgres, migrate, urlFor } from "../../scripts/postgres";

declare module "vitest" {
  interface ProvidedContext {
    postgresPort: number;
  }
}

const MIGRATIONS = "prisma/migrations";
// The data is thrown away afterwards, so don't wait for the disk.
const FLAGS = ["-c", "fsync=off", "-c", "max_connections=300"];

/** One Postgres for the whole run. Each test file gets its own copy of the migrated database. */
export default async function setup(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), "relay-test-"));
  await cp(await preparedCluster(), directory, { recursive: true });

  const port = await freePort();
  const postgres = localPostgres({ directory, port, keepData: true, flags: FLAGS });
  await postgres.start();
  project.provide("postgresPort", port);

  return async () => {
    await postgres.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  };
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
  const port = await freePort();
  const postgres = localPostgres({ directory, port, keepData: true, flags: FLAGS });
  try {
    await postgres.initialise();
    await postgres.start();
    await postgres.createDatabase("relay_template");
    await migrate(urlFor(port, "relay_template"));
  } catch (error) {
    await postgres.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
  await postgres.stop();
  await rename(directory, ready);
  return ready;
}
