import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // Migrations need a session, which a transaction-mode pooler doesn't give.
    // DIRECT_URL is only needed when DATABASE_URL points at such a pooler.
    url: process.env.DIRECT_URL || process.env.DATABASE_URL || "",
  },
});
