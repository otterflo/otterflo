import type { ComponentProps, ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * A quiet box about how the thing on the page stands, under its name, with what helps at its right: "Its
 * connection needs a check. [Check it]". Nothing stands there while all is well. `red` is for what is broken.
 */
export function Strip({
  icon,
  tone = "quiet",
  action,
  className,
  children,
  ...props
}: ComponentProps<"div"> & {
  icon: IconSvgElement;
  tone?: "quiet" | "red";
  /** Small buttons. Without room they stand under the words. */
  action?: ReactNode;
}) {
  return (
    <div data-slot="strip" className={cn("flex min-w-0 items-start gap-3 rounded-xl border border-line-raised py-2.5 pr-3 pl-4", className)} {...props}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("mt-1 size-4 shrink-0", tone === "red" ? "text-destructive" : "text-muted-foreground")} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_240px] py-0.5 text-sm wrap-anywhere">{children}</div>
        {action ? <span className="flex shrink-0 items-center gap-1">{action}</span> : null}
      </div>
    </div>
  );
}
