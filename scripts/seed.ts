/** `npm run db:seed`: replaces everything in the database with the demo data. */
import { existsSync } from "node:fs";
import { devDatabase, urlFor } from "./postgres";

if (existsSync(".env")) process.loadEnvFile(".env");
const local = devDatabase();
process.env.DATABASE_URL ??= urlFor(local.port, local.name);

const { hostname } = new URL(process.env.DATABASE_URL);
if (process.env.DEMO_MODE !== "true" && !["localhost", "127.0.0.1"].includes(hostname)) {
  console.error(`This would delete every event on ${hostname}. Set DEMO_MODE=true if that is what you want.`);
  process.exit(1);
}

const { db } = await import("../src/server/db");
await (await import("../src/server/demo")).resetDemo();
console.log(`Added ${await db.event.count()} made-up events.`);
await db.$disconnect();
