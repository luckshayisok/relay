/** `npm run worker`: a long-lived process that delivers whatever is due. */
import { db } from "./server/db";
import { runForever } from "./server/delivery/worker";

const stopping = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log("Finishing the requests in the air, then stopping.");
    stopping.abort();
  });
}

console.log("Worker started.");
await runForever(stopping.signal);
await db.$disconnect();
