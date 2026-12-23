import pg from "pg";
import { afterAll, beforeEach, inject } from "vitest";
import { urlFor } from "../../scripts/postgres";

const port = inject("postgresPort");
const database = `relay_${crypto.randomUUID().replaceAll("-", "")}`;

const admin = new pg.Client({ connectionString: urlFor(port, "postgres") });
await admin.connect();
await admin.query(`CREATE DATABASE ${database} TEMPLATE relay_template`);
await admin.end();

process.env.DATABASE_URL = urlFor(port, database);
process.env.APP_URL = "http://localhost:3000";
process.env.DELIVERY_MODE = "worker";
process.env.ALLOW_PRIVATE_DESTINATIONS = "true"; // the receivers in these tests run on this computer
for (const name of ["RELAY_SIGNING_SECRET", "STRIPE_WEBHOOK_SECRET", "SHOPIFY_WEBHOOK_SECRET", "GITHUB_WEBHOOK_SECRET"]) {
  delete process.env[name];
}

const { db } = await import("@/server/db");

beforeEach(async () => {
  await db.$executeRaw`TRUNCATE event, destination, replay, incident CASCADE`;
});

afterAll(async () => {
  await db.$disconnect();
});
