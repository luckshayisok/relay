# How Relay works

One Postgres holds the events, the queue and the history, so there is no second system to disagree with it.

```mermaid
flowchart LR
    P["Stripe, Shopify,<br>GitHub, others"] -->|"1. request"| I["Intake<br>/ingest/name"]
    I -->|"2. event and what it owes,<br>in one transaction"| D[("Postgres")]
    I -.->|"3. 200, only after the commit"| P
    D -->|"4. what is due, if the<br>app has a free slot"| W["Worker"]
    W -->|"5. the same body"| A["Store API"]
    W -->|"5."| B["Warehouse"]
    W -->|"6. what came back,<br>and when to try next"| D
    C["Timer in the database,<br>every 5 seconds"] -.->|"wakes it if<br>something is due"| W
    R["Riya"] -->|"replay"| D
```

An event is written together with one *delivery* for each app that wants it. Only then does the provider hear 200. If saving fails, it hears 503. Its own event id is unique in the table, so a repeat is counted and not delivered twice. The screens read the same rows the worker writes.

| Table | One row is |
| --- | --- |
| `event` | What a provider told us, character for character |
| `destination` | An app: its address, the events it wants, its time limit, its retry schedule and how many requests it gets at once |
| `delivery` | "This event is owed to this app": the status, the next try, and until when a worker has it |
| `attempt` | One request: when, how long, the headers and the first 4 KB of the answer |
| `replay` | Someone pressed Replay. New deliveries point to it, and the old ones stay |
| `incident` | An outage of one app, from the first failure to the next success |

(`simulated_receipt` is only for the sandbox: what its own apps received.)

## If Relay crashes in the middle of a delivery

A worker gets each delivery on a lease: the app's time limit plus 15 seconds. The try is written down before the request goes out. If the worker dies, the lease runs out, and the next worker marks that try as interrupted and sends again. If the first one was only slow, it can't overwrite the newer result, because every claim raises the try number and only the latest may write. `npm run load` kills a worker halfway through 100 events to check this. On the live database, the online worker took over 0.3 to 3.9 seconds after the leases of a killed one had run out, in three tests.

## Can an app get the same event twice?

Yes. If the app did the work and the connection broke before it could answer, nobody can know, and twice is better than never. Every try and every replay carries the same `Idempotency-Key`. The app should save that key in the same transaction as the work, and just answer 200 when it's already there. It can't count on the order either, because a retried event arrives after newer ones.

## How a slow app is kept from delaying the others

Each app has its own slots, five unless you change it. A worker counts them in the database before it claims, so the limit holds across any number of workers. An app that hangs fills its own slots and gets nothing more until one is free. The others don't notice.

## When it tries again, and when it stops

| The app answers | Relay |
| --- | --- |
| 5xx, 408, 429, 401, 403, 404, too late, or not at all | Tries again. The wait doubles each time and is partly random, so a restarted app isn't hit by everything at once |
| 400, 405, 410, 413, 415, 422, or a redirect | Stops and asks a person, because the same request would get the same answer |

401, 403 and 404 are in the first row because that's what a bad deploy looks like. The standard schedule makes 16 tries over at least four hours. When an app answers again, each success sends two waiting events along at once. The backlog is gone in a few rounds, but stops by itself if the app falls over again.

## Where it runs

On Vercel and a Supabase Postgres, both in Ireland. No free host considered keeps a worker running all month. Render's free services [sleep after 15 minutes](https://render.com/docs/free) without a request. Vercel's functions [end after 300 seconds](https://vercel.com/docs/functions/configuring-functions/duration), and its daemons, still in beta, [use up the free quota](https://vercel.com/docs/daemons/limits) in 9 to 17 days. So here the queue wakes the worker: a timer in Postgres (`pg_cron`) looks every five seconds and calls Relay only if something is due. Vercel's own schedule calls every 15 minutes in case that stops. Where a process can stay up, the same loop runs as `npm run worker`.

## At 100 times the traffic

Say 100,000 events a day instead of 1,000. The numbers were measured on a laptop, with the demo's short payloads:

1. **Space runs out first.** An event for two apps takes about 4 KB, so the [free 500 MB](https://supabase.com/pricing) are full in a day and a half. Bodies and answers would move to object storage after a few days, and the tables would be split by day, so that deleting means dropping a table.
2. **Then the overview.** It counts every event of the period each time it is opened. Running totals would fix that.
3. **Then claiming.** Workers take turns on one lock, and results for one app are written one at a time. That managed about 300 deliveries a second. Beyond it, each group of apps would get its own queue. A delivery belongs to exactly one app, so the data wouldn't have to change.

## What was traded away

- **Postgres instead of a real queue.** Slower at the top end, but an event and what it owes can't get separated.
- **One lock for claiming instead of `SKIP LOCKED`.** Less throughput, for a limit per app that always holds.
- **Screens that ask again every few seconds instead of a live connection.** A little later, with nothing to reconnect.
