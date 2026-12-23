import { PrismaPg } from "@prisma/adapter-pg";
import { type Prisma, PrismaClient } from "@/generated/prisma/client";

function connect() {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX ?? 10),
    }),
    // The default is to give up after two seconds of waiting for a connection.
    // During a burst that would turn away events we could have recorded.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  });
}

// `next dev` reloads modules on every change. Without this each reload leaks a pool.
const shared = globalThis as unknown as { relayDb?: PrismaClient };
export const db = (shared.relayDb ??= connect());

/** Either the plain client or a transaction, for code that works inside both. */
export type Db = Prisma.TransactionClient;
