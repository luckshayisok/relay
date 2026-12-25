"use client";

import { CircleAlert, FlaskConical, Rows3, Split, TextSearch } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { number } from "@/lib/format";

const PLACES = [
  { href: "/", label: "Overview", icon: Rows3 },
  { href: "/events", label: "Events", icon: TextSearch },
  { href: "/needs-you", label: "Needs you", icon: CircleAlert },
  { href: "/destinations", label: "Destinations", icon: Split },
  { href: "/sandbox", label: "Sandbox", icon: FlaskConical },
];

const isHere = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

/** The only thing on a normal day that is allowed to be red. */
const Light = ({ count }: { count: number }) => (
  <span className="rounded-sm bg-warning px-1.5 text-xs leading-5 font-bold text-on-warning tabular-nums">{number(count)}</span>
);

export function TopBar({ needsYou, demo }: { needsYou: number; demo: boolean }) {
  const path = usePathname();
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex h-14 max-w-6xl items-stretch gap-8 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 text-lg font-bold">
          <Logo />
          Relay
        </Link>
        <nav aria-label="Main" className="hidden items-stretch gap-6 md:flex">
          {PLACES.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={isHere(path, href) ? "page" : undefined}
              className="-mb-px flex items-center gap-2 border-b-2 border-transparent whitespace-nowrap text-soft hover:text-ink aria-[current=page]:border-ink aria-[current=page]:text-ink"
            >
              {label}
              {href === "/needs-you" && needsYou > 0 && <Light count={needsYou} />}
            </Link>
          ))}
        </nav>
        {demo && (
          <p className="ml-auto self-center text-sm whitespace-nowrap text-soft">
            Demo<span className="md:max-lg:hidden"> with made-up data</span>
          </p>
        )}
      </div>
    </header>
  );
}

/** On a phone the same five places sit within reach of a thumb. */
export function TabBar({ needsYou }: { needsYou: number }) {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-rule bg-sheet pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {PLACES.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={isHere(path, href) ? "page" : undefined}
          className="relative flex h-15 flex-col items-center justify-center gap-1 text-[0.6875rem] text-soft aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_2px_0_var(--ink)]"
        >
          <Icon size={20} strokeWidth={1.75} aria-hidden />
          {label}
          {href === "/needs-you" && needsYou > 0 && (
            <span className="absolute top-1 left-[calc(50%+0.5rem)]">
              <Light count={needsYou} />
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** Three lines of the register: every mark filled in. */
function Logo() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="fill-action">
      <rect x="1" y="1" width="5" height="7.5" rx="0.75" />
      <rect x="7.5" y="1" width="5" height="7.5" rx="0.75" />
      <rect x="14" y="1" width="5" height="7.5" rx="0.75" />
      <rect x="1" y="11.5" width="5" height="7.5" rx="0.75" />
      <rect x="7.5" y="11.5" width="5" height="7.5" rx="0.75" />
      <rect x="14.5" y="12" width="4" height="6.5" rx="0.5" className="fill-none stroke-action" />
    </svg>
  );
}
