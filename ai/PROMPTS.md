# How AI was used

Relay was built in one Claude Code conversation (desktop app, Claude Opus 5.6) from 23 to 25 December 2026. The app kept it as two sessions, because on the 24th the AI was stopped and the last message written anew. The second session starts there, with a summary of the first. [sessions/](sessions/) holds each of them twice: the raw file, and a short version that is quicker to read. The AI also wrote the first draft of every document here, including this one.

## The prompt that shaped it most

The first one: the assignment, the wanted stack, and a list of what "done" means. Three sentences in it did most of the work.

> Do not assume that serverless functions can safely act as a continuous background worker.

This made the AI look up what the free hosts allow before it wrote any code. None of the ones it looked at keeps a worker running all month, which is why the database wakes the worker here.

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
| It had written that no free host keeps a worker running. Vercel had just begun to offer that, as a beta | Reading Vercel's pages again before going online | The sentence. The design stayed, because the free quota lasts 9 to 17 days a month |
| Its first upload to Vercel contained the local test database, 2,826 files instead of 138. Vercel's tool doesn't follow `.gitignore` | Trying the upload before any real password existed, and counting the files | A `.vercelignore`. That database only held made-up data |
| It had only tried the filters on a computer that answers at once. Online, a menu jumped back to its old value for a quarter of a second, and of two quick choices the first was lost | Using the live site over a real network | The menus show a choice right away and keep it until the list is there |
| "Store API hasn't accepted anything since 22:54", while the marks below it showed more than 90 accepted events in between. An app that failed again within ten minutes was always called the same outage, even if everything had arrived in the meantime | Breaking the same app twice on the live site | An outage that has been dealt with stays over, and the next one gets its own alert. An app that keeps going up and down is now described that way |
| "99 are recorded so far", said the sandbox after Relay had accepted 100 events. None was missing, it just hadn't looked them all up yet. Had Relay refused every one, it would have said "All of them are recorded" | Sending 100 events on the live site and watching the sentence change | It says that it is checking until it has looked up every event. Then it goes by the database |
| An event that had arrived at once was called "recovered" and counted under "needed more than one try", just because someone also sent it to another app | Sending one event to one more app on the live site and then reading its page | One definition of a retry for every screen: a try that was made because an earlier one had failed |
| Typing a date into the filter broke the screen halfway through the year, because 20 counts as the year 20. The test had passed, with all digits typed at once | Reading the server's log after the test, although every screen had looked right | A date counts once its year makes sense |
| "Clear the filters" showed every event but left the old text in the search box, and the next choice from a menu searched for it again | Asking the same question of the field next to the broken one | The box shows what the list goes by, except for what is being typed at that moment |
| "Relay accepted 100 of 100. Only 0 of them are recorded", said the sandbox after "Start the demo over". It was still asking about events that had just been removed | Reading the code for more of that kind, then doing what the README suggests in that order | The sandbox starts over together with the demo, also when somebody else presses the button |

## How its work was checked

- The tests use a real Postgres and real HTTP. One kills the worker in the middle of a request.
- 38 safeguards were broken on purpose, one at a time, such as the transaction around an event or the limit per app. A test failed for every one of them.
- `npm run load` sends 100 events at once to a production build with one app broken, and kills the worker halfway.
- The pages were opened at laptop and phone size, in light and dark, and the main steps were done with only the keyboard.
- A fresh copy was installed and started with the two commands from the README.
- The live site was tested as well: 100 events at once, every address without the password, retries that only the real Supabase timer could have started, and a worker killed while it was delivering from the live database. Then the AI used every screen and button there in a real browser. The last seven rows of the table come from that, or from looking for more of the same.

## Rules, skills and agents

- [AGENTS.md](../AGENTS.md) is written by Next.js. It tells the AI to read the documentation of the installed version, which is newer than what it learned in training.
- Three Claude Code skills: `frontend-design`, about avoiding what every generated page looks like, `dataviz`, which brought the script that measures colours, and `built-in-browser`, the app's guide to the browser that the AI tested with.
- No other agents. One conversation did everything.

## Paxel

Not used. It needs Docker, which isn't on this computer. So there is no report, and nothing in it to disagree with.

## What was removed from the sessions

As the assignment asks: e-mail addresses, names, account ids, network addresses, passwords, and anything that looks like a key. What the account pages at Vercel and Supabase showed is gone too, and so is every picture that isn't known to be harmless, because a picture can't be searched for private words. A note in square brackets says where.

The app's own bookkeeping lines are left out as well, and the encrypted form of the AI's thinking, because nobody can check what is in it. [scripts/export-sessions.mjs](../scripts/export-sessions.mjs) does all this, and stops if something is left. The files end where the export ran, so the steps after it, such as committing them, aren't in there.

## Still to write, by the person who built this

- [ ] A prompt that failed, and the rewrite that worked
- [ ] A decision made against the AI's suggestion
- [ ] How many hours it took
