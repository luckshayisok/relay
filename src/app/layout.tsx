import type { Metadata, Viewport } from "next";
import { B612, B612_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

/*
 * B612 was drawn for Airbus cockpit screens, to be read quickly and correctly by
 * someone under pressure. That is Riya, the morning after.
 */
const b612 = B612({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-b612" });
const b612Mono = B612_Mono({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-b612-mono",
  // Not on every screen, so it isn't loaded ahead of time. Until it's there, use one that is also monospaced.
  preload: false,
  adjustFontFallback: false,
  fallback: ["ui-monospace", "monospace"],
});

export const metadata: Metadata = {
  title: "Relay",
  description: "Takes in your webhooks, delivers them to your apps, and accounts for every one.",
  robots: { index: false },
  // Signed in, this changes when something needs someone. See (app)/layout.tsx.
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e8edf0" },
    { media: "(prefers-color-scheme: dark)", color: "#0c151a" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${b612.variable} ${b612Mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
