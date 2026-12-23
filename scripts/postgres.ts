import { execFile } from "node:child_process";
import net from "node:net";
import { promisify } from "node:util";
import EmbeddedPostgres from "embedded-postgres";

const LOGIN = "postgres";

export const urlFor = (port: number, database: string) => `postgresql://${LOGIN}:${LOGIN}@127.0.0.1:${port}/${database}`;

/** The database `npm run dev` starts when DATABASE_URL isn't set. */
export const devDatabase = () => ({ port: Number(process.env.LOCAL_POSTGRES_PORT ?? 54329), name: "relay" });

/**
 * A real Postgres that comes with `npm install`, so nobody has to set one up.
 * Only for development and tests.
 */
export function localPostgres(options: { directory: string; port: number; keepData: boolean; flags?: string[] }) {
  return new EmbeddedPostgres({
    databaseDir: options.directory,
    port: options.port,
    user: LOGIN,
    password: LOGIN,
    persistent: options.keepData,
    // Without these the encoding follows the computer's language settings, and on
    // Windows that isn't UTF-8.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-c", "timezone=UTC", ...(options.flags ?? [])],
    onLog: () => {},
    onError: (message) => {
      if (message) console.error(String(message).trim());
    },
  });
}

export async function migrate(databaseUrl: string): Promise<void> {
  await promisify(execFile)(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: "", PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  });
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
