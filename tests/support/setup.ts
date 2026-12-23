import { afterAll, beforeEach, inject } from "vitest";
import { copyDatabase } from "../../scripts/postgres";

process.env.DATABASE_URL = await copyDatabase(inject("postgresPort"));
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
