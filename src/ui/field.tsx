import type { ComponentProps } from "react";

/** 16px on phones, because iOS zooms in on anything smaller. */
export const fieldClass =
  "h-11 min-w-0 rounded-md border border-control bg-sheet px-2.5 text-[1rem] text-ink placeholder:text-soft hover:border-ink aria-invalid:border-warning sm:h-9 sm:text-sm";

export const Input = ({ className = "", ...props }: ComponentProps<"input">) => <input {...props} className={`${fieldClass} ${className}`} />;

export const Select = ({ className = "", ...props }: ComponentProps<"select">) => <select {...props} className={`${fieldClass} pr-1 ${className}`} />;
