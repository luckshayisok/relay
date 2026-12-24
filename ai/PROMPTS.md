# How AI was used

Relay was built in one Claude Code session (desktop app, Claude Opus 5.6) on 23 and 24 December 2026. [sessions/](sessions/) holds it twice: the raw file, and a short version that is quicker to read. The AI also wrote the first draft of every document here, including this one.

## The prompt that shaped it most

The first one: the assignment, the wanted stack, and a list of what "done" means. Three sentences in it did most of the work.

> Do not assume that serverless functions can safely act as a continuous background worker.

This made the AI look up what the free hosts allow before it wrote any code. None of the ones it looked at keeps a worker running, which is why the database wakes the worker here.

> Do not claim test success unless the tests have actually run.

This is where the sabotage below and the fresh copy come from.

> also remember we aint building an ai slop so , we know what to build

This ruled out the usual dashboard of equal cards and charts. The first screen became a sentence, a button and one mark per event.

## Where the AI was wrong

| What it got wrong | How that came out | What changed |
| --- | --- | --- |
| It planned the hosting from search results and memory. Vercel's cron jobs are being replaced, Supabase offers every table through a web API of its own, and the Postgres driver doesn't encrypt unless it's told to | Reading the vendors' pages before writing the deployment files | A schedule every 15 minutes, row security on every table, encryption for any database that is somewhere else |
| It picked colours by feel | Measuring contrast and colour blindness with a script | New colours, found by a search instead of by eye |
| "Needs you" listed an outage that Relay was still handling, and the overview took credit for replays a person had done | Causing an outage and reading the page the way Riya would | Strict rules for the headline, and a test for each situation |
| An app that came back got its waiting events up to an hour later | Going through a running outage step by step | Every success now lets two waiting events go. Timed with 100 events, all of them arrived within 2.1 seconds |
| Twice it explained a click that did nothing as a quirk of its own test. A page can be seen before its script has started, and "Replay" ignored every click until then, for up to a second on a slow phone | Pressing the button in a real, slowed-down browser the moment it appeared | Every button that does something is a small form. React keeps those until it can run them |
| "Start the demo over" emptied tables that a busy worker was using. The two could lock each other out, and then the reset failed | Running the finished build once more the way it runs on Vercel, after everything had passed | The reset gives way to the worker. Measuring this turned up a second, rarer lockout between two workers. Both have a test that failed before the fix |
| The overview contradicted itself. Store API was "accepting events again" and "not accepting anything" in one paragraph, and 8 events were waiting where the list beside it said 4. It had counted an event once for every app | Breaking an app a second time in the demo, and comparing the numbers on one screenshot with each other | Headlines count events, and an old outage knows about a newer one. The number on every page was then compared with the database |
| It called a refused connection "its last answer" | Reading the pages for an app that is really off, not only for one that answers with an error | The words only speak of an answer when one came back |
| Two of the sabotages described below counted as caught for the wrong reason. One edit had simply broken the file | Reading why each run had failed, not only that it had | Both were done again |
| `npm run dev` would have replaced the events in someone's own database with demo data, as long as no app had been added to it | Reading the script once more before describing it in the README | It only touches a database it made itself |
| A service called "constructor" was told to try again forever | Sending odd names and odd bodies on purpose | Names are looked up safely, with a test |

## How its work was checked

- The tests use a real Postgres and real HTTP. One kills the worker in the middle of a request.
- 27 safeguards were broken on purpose, one at a time, such as the transaction around an event or the limit per app. A test failed for every one of them.
- `npm run load` sends 100 events at once to a production build with one app broken, and kills the worker halfway.
- The pages were opened at laptop and phone size, in light and dark, and the main steps were done with only the keyboard.
- A fresh copy was installed and started with the two commands from the README.

## Rules, skills and agents

- [AGENTS.md](../AGENTS.md) is written by Next.js. It tells the AI to read the documentation of the installed version, which is newer than what it learned in training.
- Two Claude Code skills: `frontend-design`, about avoiding what every generated page looks like, and `dataviz`, which brought the script that measures colours.
- No other agents. One session did everything.

## Paxel

Not used. It needs Docker, which isn't on this computer. So there is no report, and nothing in it to disagree with.

## What was removed from the sessions

As the assignment asks: e-mail addresses, names, account ids, network addresses, and anything that looks like a key. The app's own bookkeeping lines are gone too, and the encrypted form of the AI's thinking, because nobody can check what is in it. [scripts/export-sessions.mjs](../scripts/export-sessions.mjs) does it, and stops if something is left.

## Still to write, by the person who built this

- [ ] A prompt that failed, and the rewrite that worked
- [ ] A decision made against the AI's suggestion
- [ ] How many hours it took
