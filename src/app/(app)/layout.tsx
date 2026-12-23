import type { Metadata } from "next";
import { cache, type ReactNode } from "react";
import { number } from "@/lib/format";
import { env } from "@/server/env";
import { pulse } from "@/server/queries/attention";
import { viewerTimeZone } from "@/server/viewer";
import { ButtonLink } from "@/ui/button";
import { Clock } from "@/ui/clock";
import { Live } from "@/ui/live";
import { TabBar, TopBar } from "@/ui/shell";
import { Toaster } from "@/ui/toast";

/** Every screen shows what is true right now, so nothing is prepared ahead of time. */
export const dynamic = "force-dynamic";
/** Pressing "Replay" also starts delivering, which continues after the response. */
export const maxDuration = 300;

/** Null when the database can't be reached. */
const getPulse = cache(() =>
  pulse().catch((error) => {
    console.error("Couldn't read from the database:", error);
    return null;
  }),
);

/** The browser tab says how many events need someone, so a pinned tab is enough to notice. */
export async function generateMetadata(): Promise<Metadata> {
  const needsYou = (await getPulse())?.needsYou ?? 0;
  const count = needsYou > 0 ? `(${number(needsYou)}) ` : "";
  return {
    // The default is for the overview. Next.js doesn't apply a template to the page in the same folder.
    title: { template: `${count}%s | Relay`, default: `${count}Overview | Relay` },
    icons: { icon: needsYou > 0 ? "/icon-needs-you.svg" : "/icon.svg" },
  };
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const now = await getPulse();
  if (!now) return <DatabaseUnreachable />;

  return (
    <Clock timeZone={await viewerTimeZone()} now={serverTime()}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-40 focus:rounded-md focus:bg-sheet focus:px-4 focus:py-2">
        Skip to content
      </a>
      <TopBar needsYou={now.needsYou} demo={env().DEMO_MODE} />
      <main id="main" className="mx-auto max-w-6xl px-4 pb-28 sm:px-6 md:pb-20">
        {children}
      </main>
      <TabBar needsYou={now.needsYou} />
      <Live moving={now.moving} />
      <Toaster />
    </Clock>
  );
}

const serverTime = () => Date.now();

function DatabaseUnreachable() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-20 sm:px-6">
      <h1 className="text-verdict">Relay can’t reach its database.</h1>
      <p className="mt-4 text-lg text-soft">
        Everything recorded so far is safe, but nothing new can be saved until it’s back. Relay is answering webhooks with
        503, so Stripe and Shopify will send them again by themselves. GitHub doesn’t do that, so redeliver those from the
        webhook’s settings page.
      </p>
      <ButtonLink look="primary" href="/" className="mt-8">
        Check again
      </ButtonLink>
    </main>
  );
}
