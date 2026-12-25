# Relay

Every event accounted for.

Stripe, Shopify and GitHub tell your server what happened by sending it a request. When your server is down, each of them handles that differently, and you hear about it from a customer. Relay sits in between. It saves every event before it says "received", delivers it to each of your apps separately and keeps trying while an app is down. What it can't fix by itself, it explains, with one button to put it right.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/overview-dark.png">
  <img src="docs/overview-light.png" alt="The overview: 35 events need you, a button to replay them, and every event of the last 24 hours as a mark">
</picture>

- [PRODUCT.md](PRODUCT.md): the problem, what was left out and why
- [ARCHITECTURE.md](ARCHITECTURE.md): how it works, and what happens when things break
- [ai/PROMPTS.md](ai/PROMPTS.md): how AI was used

## Try it

**[relay-kappa-ashy.vercel.app](https://relay-kappa-ashy.vercel.app)** runs the demo. The password came with the link to this page. The demo opens on the day of an outage.

1. Read the headline on **Overview** and press **Replay 34 events to Store API**. The red marks turn green.
2. Open **Sandbox**, set Store API to **Fail** and press **Send event**. Warehouse gets it, Store API doesn't, and you see every try.
3. Press **Send 100 different ones**, then set Store API back to **Accept**. What is still waiting goes through by itself. What ran out of tries is on **Needs you**.

**Start the demo over**, at the top of the sandbox, puts everything back.

The apps in the sandbox are part of Relay, so you need no server of your own. Events still go to them over HTTP, through the same queue and the same worker as any other. To send one from outside:

```bash
curl https://relay-kappa-ashy.vercel.app/ingest/stripe -H "content-type: application/json" -d '{"id":"evt_made_up_1","type":"payment_intent.succeeded"}'
```

## Run it on your computer

You need Node 22.12 or newer. A Postgres comes along with the install.

```bash
npm install
npm run dev
```

Then open http://localhost:3000. The first start takes about 20 seconds.

| Command | What it does |
| --- | --- |
| `npm test` | The tests, against a real Postgres |
| `npm run build`, then `npm run load` | Sends 100 events in one go to a production build, with one app broken. Kills the worker halfway. Then checks that every event is there and arrived |
| `npm run load -- https://your-relay` | The same 100 events to a Relay that is already running. Set `RELAY_PASSWORD` first if it has one |
| `npm run db:seed` | Puts the demo data back |

To use a Postgres of your own, set `DATABASE_URL` in `.env` and run `npm run db:migrate`. `npm run dev` doesn't change the tables or fill in demo data in a database it didn't make.

## Put it online for free

The web pages and the intake run on Vercel. A Supabase Postgres is the store, the queue and the alarm clock.

1. **Supabase.** Create a project, with a database password of letters and digits only. Press **Connect**, choose **Direct**, and copy two addresses, the transaction pooler and the session pooler. Put the password into both.
2. **Vercel.** Import this repository, add these variables for Production, and deploy. The build creates the tables. Then choose the region closest to the database under Settings > Functions, and deploy once more. The free plan only builds commits by the owner of the Vercel account, so your GitHub login has to be connected under Account Settings > Authentication.

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | The transaction pooler address, port 6543 |
   | `DIRECT_URL` | The session pooler address, port 5432 |
   | `RELAY_PASSWORD` | A long password for the web pages |
   | `CRON_SECRET` | Any long random text |
   | `DEMO_MODE` | `true` for the demo. Leave it out for real events |

3. **Supabase again.** Open the SQL editor, paste [scripts/schedule.sql](scripts/schedule.sql), fill in the two values at the top and run it. From then on the database wakes Relay whenever a retry is due.
4. **Check it** with `npm run load -- https://your-relay.vercel.app`. In the demo, press **Start the demo over** in the sandbox once to fill it.

On a host that keeps processes running, you don't need step 3. Set `DATABASE_URL`, `APP_URL` and `RELAY_PASSWORD`, run `npm run build` and `npm run db:migrate`, and then keep `npm start` and `npm run worker` running next to each other. There can be as many workers as you like, but keep them near the database. Finding work takes nine round trips, so a worker 160 ms away sent retries up to 3.3 seconds late.

[.env.example](.env.example) explains every setting. The ones to know before real use are `STRIPE_WEBHOOK_SECRET`, `SHOPIFY_WEBHOOK_SECRET` and `GITHUB_WEBHOOK_SECRET`. Until they are set, Relay takes anything sent to those addresses.

## Known problems

- **If Relay itself is down, it depends on the sender.** Stripe and Shopify try again. GitHub doesn't, so those have to be redelivered from the webhook's settings page.
- **An app can get an event twice, or out of order.** [ARCHITECTURE.md](ARCHITECTURE.md) says when, and what the app should do.
- **A body over 1 MB is refused.** GitHub can send more than that for a very large push.
- **There is one password for everyone**, and nothing limits how often someone can guess it.
- **Nothing limits how much a stranger can send** to an address whose signature check is off.
- **On Vercel, a retry can be some seconds late.** The database looks every five seconds, and the function has to start. The ones measured on the live site were up to 4.6 seconds late. If the database last called Relay about 75 to 110 seconds earlier, its next call fails, most likely because it reuses a connection that Vercel has closed by then. It calls again five seconds later, so those retries were up to 9 seconds late.
- **Relay's own errors are only in Vercel's log**, and the free plan keeps that for an hour.
- **Free Supabase projects are [paused after a week without activity](https://supabase.com/pricing).** Vercel's schedule reaches the database every 15 minutes, which should count as activity. That schedule is a beta feature.
- **The database's certificate isn't checked**, because Supabase signs its own. The connection is encrypted.
- **The overview draws the last 600 events** of a period. The counts beside it always cover all of them.
- **The test of `schedule.sql` uses stand-ins** for pg_cron, pg_net and Supabase's vault, because the Postgres that comes with the tests doesn't have them. The real ones were checked on the live site, last on 25 December 2026.
- **When developing:** after adding a folder under `src/app`, save a change to `src/app/globals.css` once. Otherwise the styles used in it are missing until the next start.

## Assumptions

- Three people who trust each other need a password, not accounts and roles.
- The provider's own event id decides what is the same event. For other services Relay reads it from a `webhook-id`, `idempotency-key` or `x-event-id` header. Without one, every request counts as new, because guessing could throw away a real event.
- Riya's outage lasted 20 minutes. The standard schedule covers at least 4 hours, and there is one for two days.

## Where things are

```
src/app/ingest           takes webhooks in
src/server/ingest.ts     saves an event and everything it owes, in one transaction
src/server/delivery/     the worker: claim, send, settle
src/server/incidents.ts  decides when failures are one outage
src/server/replay.ts     sends again without losing history
src/lib/retry.ts         when to try again, and when to stop
src/server/queries/      what each screen reads
src/app/(app)/           the screens
src/ui/                  the pieces they share
tests/                   the parts that would hurt most
```
