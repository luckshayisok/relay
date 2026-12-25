import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { claimDue } from "@/server/delivery/claim";
import { addDestination, sendEvent } from "./support/helpers";

/**
 * scripts/schedule.sql needs extensions that only exist on Supabase. These stand-ins
 * have the same names and arguments, so everything but the extensions gets tested.
 */
const SUPABASE = `
  CREATE SCHEMA cron;
  CREATE TABLE cron.job (name text PRIMARY KEY, schedule text, command text);
  CREATE TABLE cron.job_run_details (end_time timestamptz);
  CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS void LANGUAGE sql AS $f$
    INSERT INTO cron.job VALUES ($1, $2, $3) ON CONFLICT (name) DO UPDATE SET schedule = $2, command = $3 $f$;

  CREATE SCHEMA net;
  CREATE TABLE net.call (url text, headers jsonb);
  CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}',
                                timeout_milliseconds int DEFAULT 2000) RETURNS bigint LANGUAGE sql AS $f$
    INSERT INTO net.call VALUES ($1, $4) RETURNING 1::bigint $f$;

  CREATE SCHEMA vault;
  CREATE TABLE vault.secrets (name text UNIQUE, secret text);
  CREATE VIEW vault.decrypted_secrets AS SELECT name, secret AS decrypted_secret FROM vault.secrets;
  CREATE FUNCTION vault.create_secret(new_secret text, new_name text) RETURNS void LANGUAGE sql AS $f$
    INSERT INTO vault.secrets VALUES ($2, $1) $f$;`;

const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
const script = (await readFile("scripts/schedule.sql", "utf8")).replaceAll(/^CREATE EXTENSION.*$/gm, "");
const filledIn = script.replace("https://YOUR-APP.vercel.app", "https://relay.test/").replace("THE SAME VALUE AS CRON_SECRET ON VERCEL", "made-up-secret");

/** Runs a job the way pg_cron does. Returns what the database asked of the outside world. */
async function run(job: string) {
  const { rows } = await database.query("SELECT command FROM cron.job WHERE name = $1", [job]);
  await database.query("TRUNCATE net.call");
  await database.query(rows[0].command);
  return (await database.query("SELECT url, headers FROM net.call")).rows;
}

beforeAll(async () => {
  await database.connect();
  await database.query(SUPABASE);
});
beforeEach(() => database.query(filledIn));
afterAll(() => database.end());

test("someone else in the database finds nothing, even with permission to read everything", async () => {
  await addDestination("http://127.0.0.1:9");
  await sendEvent();
  const { rows: relations } = await database.query<{ name: string }>(`
    SELECT oid::regclass::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')`);
  expect(relations.map(({ name }) => name)).toEqual(expect.arrayContaining(["event", "delivery", "current_delivery"]));

  const readable: string[] = [];
  await database.query("BEGIN; CREATE ROLE visitor; GRANT SELECT ON ALL TABLES IN SCHEMA public TO visitor; SET LOCAL ROLE visitor");
  try {
    for (const { name } of relations) if ((await database.query(`SELECT FROM ${name}`)).rowCount) readable.push(name);
  } finally {
    await database.query("ROLLBACK");
  }
  expect(readable).toEqual([]);
});

test("the setup script doesn't run with its example values", async () => {
  await expect(database.query(script)).rejects.toThrow("Fill in relay_url and relay_secret");
});

test("Relay is called when a delivery is due, and left alone otherwise", async () => {
  const app = await addDestination("http://127.0.0.1:9", { maxInFlight: 2 });
  expect(await run("relay-deliver")).toEqual([]);

  await sendEvent();
  expect(await run("relay-deliver")).toEqual([
    { url: "https://relay.test/api/worker/run", headers: { "Content-Type": "application/json", Authorization: "Bearer made-up-secret" } },
  ]);

  // Somebody is already on it.
  await claimDue(1);
  expect(await run("relay-deliver")).toEqual([]);

  // Another one arrives, and then as many as the app can take are being sent.
  await sendEvent();
  await sendEvent();
  expect(await run("relay-deliver")).toHaveLength(1);
  await claimDue(1);
  expect(await run("relay-deliver")).toEqual([]);

  // The worker that had them died.
  await db.$executeRaw`UPDATE delivery SET lease_until = now() - interval '1 second' WHERE status = 'delivering'`;
  expect(await run("relay-deliver")).toHaveLength(1);

  await db.destination.update({ where: { id: app.id }, data: { pausedAt: new Date() } });
  expect(await run("relay-deliver")).toEqual([]);
  await db.destination.update({ where: { id: app.id }, data: { pausedAt: null } });

  // Nothing is due before its time.
  await db.$executeRaw`UPDATE delivery SET status = 'pending', next_attempt_at = now() + interval '1 minute'`;
  expect(await run("relay-deliver")).toEqual([]);
});

test("the scheduler's own log doesn't fill the database", async () => {
  await database.query("INSERT INTO cron.job_run_details SELECT now() - make_interval(mins => m) FROM generate_series(0, 119) m");
  await run("relay-clear-log");
  const { rows } = await database.query("SELECT count(*)::int FROM cron.job_run_details");
  expect(rows[0].count).toBeLessThanOrEqual(61);
});
