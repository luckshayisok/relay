/** `npm run db:seed`: replaces everything in the database with the demo data. */
import { existsSync } from "node:fs";
import { devDatabase, urlFor } from "./postgres";

if (existsSync(".env")) process.loadEnvFile(".env");
if (!process.env.DATABASE_URL) {
  // The one `npm run dev` made, which never holds anything real. For any other
  // database, `resetDemo` insists on DEMO_MODE=true.
  const local = devDatabase();
  process.env.DATABASE_URL = urlFor(local.port, local.name);
  process.env.DEMO_MODE = "true";
}

const { db } = await import("../src/server/db");
await (await import("../src/server/demo")).resetDemo();
console.log(`Added ${await db.event.count()} made-up events.`);
await db.$disconnect();
