"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { say } from "./toast";

/** `label` says what gets copied, for example "Copy event id". */
export function CopyButton({ text, label, children }: { text: string; label: string; children?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      say({ ok: false, message: "Your browser didn't allow copying. Select the text and copy it yourself." });
    }
  }

  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      className="inline-flex items-center gap-1.5 rounded-sm p-1 align-middle text-sm text-action hover:text-action-strong"
    >
      <Icon size={15} aria-hidden />
      {children && <span>{copied ? "Copied" : children}</span>}
      <span role="status" className="sr-only">{copied ? "Copied" : ""}</span>
    </button>
  );
}
