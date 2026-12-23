import type { ReactNode } from "react";

export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-8 pb-6">
      <h1 className="text-xl">{title}</h1>
      {children}
    </div>
  );
}

export function SectionHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <h2 className="text-lg">{title}</h2>
      {children}
    </div>
  );
}

/** A white surface for things that are read closely, such as tables and records. */
export function Sheet({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-md border border-rule bg-sheet ${className}`}>{children}</div>;
}
