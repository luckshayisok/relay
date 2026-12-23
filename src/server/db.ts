import { PrismaPg } from "@prisma/adapter-pg";
import { type Prisma, PrismaClient } from "@/generated/prisma/client";
import { deliveryMode } from "./env";

/**
 * `pg` only encrypts when it is told to, and the addresses hosts give you don't tell
 * it. So Relay asks for it, unless the database runs on this computer. The certificate
 * isn't checked, because hosts such as Supabase sign their own. To have it checked,
 * add `sslmode=verify-full&sslrootcert=<file>` to DATABASE_URL.
 */
export function withEncryption(address: string | undefined): string | undefined {
  if (!address || !URL.canParse(address)) return address;
  const url = new URL(address);
  const isHere = ["localhost", "127.0.0.1", "[::1]", ""].includes(url.hostname);
  if (!isHere && !url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "no-verify");
  return url.href;
}

function connect() {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: withEncryption(process.env.DATABASE_URL),
      // Every copy of a serverless function has a pool of its own, so keep those small.
      max: Number(process.env.DB_POOL_MAX || (deliveryMode() === "serverless" ? 5 : 10)),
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
