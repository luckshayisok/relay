import { z } from "zod";

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const secret = z.string().min(8).optional();

/** Every setting Relay reads. `.env.example` explains each one. */
const schema = z.object({
  APP_URL: z.url().optional(),
  DELIVERY_MODE: z.enum(["worker", "serverless"]).optional(),
  WORKER_SECRET: secret,
  CRON_SECRET: secret,

  RELAY_PASSWORD: z.string().min(1).optional(),
  RELAY_SIGNING_SECRET: secret,
  STRIPE_WEBHOOK_SECRET: secret,
  SHOPIFY_WEBHOOK_SECRET: secret,
  GITHUB_WEBHOOK_SECRET: secret,

  ALLOW_PRIVATE_DESTINATIONS: flag,
  DEMO_MODE: flag,
  RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
});

export type Env = z.infer<typeof schema>;

/** Read on use rather than on import, so `next build` works without a database or secrets. */
export function env(): Env {
  // An empty line in a .env file means "not set", not "set to nothing".
  const given = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
  return schema.parse(given);
}

/** Where Relay itself can be reached. Simulated destinations and the ingest addresses use it. */
export function appUrl(): string {
  const configured = env().APP_URL;
  if (configured) return configured.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

/**
 * `worker`: a long-running `npm run worker` process does the delivering.
 * `serverless`: there is no such process, so each request that creates work also
 * starts delivering it, and the database wakes `/api/worker/run` for the rest.
 */
export function deliveryMode(): "worker" | "serverless" {
  return env().DELIVERY_MODE ?? (process.env.VERCEL ? "serverless" : "worker");
}
