import type { TestProject } from "vitest/node";
import { temporaryPostgres } from "../../scripts/postgres";

declare module "vitest" {
  interface ProvidedContext {
    postgresPort: number;
  }
}

/** One Postgres for the whole run. Each test file gets its own copy of the migrated database. */
export default async function setup(project: TestProject) {
  const postgres = await temporaryPostgres();
  project.provide("postgresPort", postgres.port);
  return postgres.stop;
}
