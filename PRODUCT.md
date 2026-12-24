# Why Relay is the way it is

## The problem

A server that is down for 20 minutes is normal. What hurts is the morning after: Riya can't say what she missed, who is affected, or whether it's over. And each of her services gives up in its own way. [Stripe](https://docs.stripe.com/webhooks) keeps trying for three days, [Shopify](https://shopify.dev/docs/apps/build/webhooks/troubleshoot) tries eight times in four hours and then removes the subscription, and [GitHub](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries) never tries again.

So the most important thing she does here is **find out what was missed and get it back, in one sitting**. That set the order of the first screen: a sentence ("35 events need you. Store API was down for 21 minutes"), the button that fixes it, and then every event of the day as a mark, so she can check for herself that nothing is missing.

## What people do today

- **Logs and the providers' dashboards.** Three formats, and none of them knows what her own app did with an event.
- **A queue of their own.** It retries, but it can't say which customers are waiting for an order.
- **Hookdeck or Svix Ingest.** Good products, built around their own parts: sources, connections, requests, attempts, issues. Riya would have to learn those in the middle of an incident. A failure becomes a [ticket](https://hookdeck.com/docs/issues) for a person to acknowledge, retry and resolve. And the free plans forget after [3](https://hookdeck.com/pricing) and [7 days](https://www.svix.com/pricing/), which is sooner than some customers complain.

## What Relay does differently

- **Short outages need nobody.** The standard schedule covers at least four hours, and what is waiting goes out as soon as an app answers again.
- **"Needs you" means it.** What Relay can still fix isn't on that list.
- **A replay hides nothing.** It is a new delivery next to the old one, which keeps every try and every answer.
- **Unfinished events don't expire.** Finished ones are deleted after 30 days.

## The thing nobody asked for

**Relay recognises an outage.** When three different events fail at the same app within five minutes, they become one outage with a start, an end and the customers caught in it. The page gives the next steps in order: is the app answering again, send what it missed, and which setting would have got these through without her. It is a few plain rules and no AI, so it can always say why.

Every idea had to answer one question: would it have changed Riya's morning? 34 red rows are 34 things to look at. One outage is one decision, and it starts with what she wants to know first, which is how many customers are affected. What didn't make it:

| Idea | Why not |
| --- | --- |
| Adding up the money at risk | Refunds, part payments and two events for one order make it wrong too often. She needs names, not a total |
| An AI that investigates | At 8 in the morning the page has to be right every time |
| Not sending to an app that keeps failing | One more state to understand, and a slower recovery. The limit per app already protects the others |
| Connections to Slack or e-mail | An alert is an ordinary event that any app can subscribe to, with the same retries and history |
| Deleting apps, changing payloads, teams, roles, billing | None of them gets an order back |

## Look and feel

A cockpit on a quiet flight: everything has its place, and colour appears when something wants a hand. The typeface is B612, made for cockpit screens. One mark is one event on every page. Filled is finished, hollow is on its way, large and red needs you, so nothing depends on colour alone.

The AI's first version was wrong in four places:

- Its colours failed when they were measured. In dark mode, "needs you" and "on its way" looked too much alike.
- "Needs you" listed an outage that Relay was still handling. A list that cries wolf gets ignored.
- The overview took credit for events that a person had replayed.
- In the sandbox, the button that sends an event was below the edge of the screen.

## What comes next

1. **Ask the providers what they sent.** If Relay itself is down, GitHub's events are lost until someone notices. Comparing with each provider's own list once a day would find them.
2. **A schedule per kind of event.** A payment deserves more patience than a page view.

It works if the next outage ends without anyone opening a log, if the last missed event arrives within minutes of the app coming back, and if no customer is the first to tell Riya about a lost order.
