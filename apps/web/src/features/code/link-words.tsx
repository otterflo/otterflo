import { cloneElement, type ReactElement, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";

/** Where words lead: a `<Link />` without any, or an `<a />` in a gallery. */
export type LinkTo = ReactElement<{ className?: string; title?: string; children?: ReactNode }>;

/** Words that lead somewhere, or only words where nobody knows a way. */
export function LinkWords({ to, className, title, children }: { to?: LinkTo; className?: string; title?: string; children: ReactNode }) {
  if (!to) return <span title={title}>{children}</span>;
  return cloneElement(to, { className: cn("outline-none hover:underline focus-visible:underline", className), title, children });
}
