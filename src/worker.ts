/** `npm run worker`: a long-lived process that delivers whatever is due. */
import { db } from "./server/db";
import { runForever } from "./server/delivery/worker";
import { tidy } from "./server/tidy";

const stopping = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log("Finishing the requests in the air, then stopping.");
    stopping.abort();
  });
}

const tidyUp = () => tidy().catch((error) => console.error("Tidying up failed and will run again tomorrow:", error));
void tidyUp();
setInterval(tidyUp, 24 * 3600 * 1000).unref();

console.log("Worker started.");
await runForever(stopping.signal);
await db.$disconnect();
