import type { ReactNode } from "react";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isBoolean, useStoredState } from "@/lib/local-storage";

/*
 * A group under a part of the Guide (Paper "Skills · Guide with Skills", 3XP2-0): "What Otterflo
 * remembers" and "Skills", each a row that folds what's under it, with its mark, a count and an
 * action at the right. Each person's open and closed groups stay on this device.
 */

export type GuideGroupSize = "section" | "card";

export function GuideGroup({
  id,
  icon,
  title,
  count,
  aside,
  size = "section",
  defaultOpen = true,
  children,
}: {
  /** Names where its open state is kept: `memory:team:<id>`. */
  id: string;
  icon: ReactNode;
  title: string;
  count?: number | null;
  /** At the right of the row: "Remember something", "New skill", "Last saved 2h ago". */
  aside?: ReactNode;
  size?: GuideGroupSize;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useStoredState(`otterflo.guide.group.${id}`, defaultOpen, isBoolean);
  const card = size === "card";
  return (
    <section aria-label={title} className="flex min-w-0 flex-col">
      <div className={cn("flex shrink-0 items-center gap-2 rounded-md pr-1", card ? "h-7.5 gap-1.75" : "h-8.5 pl-1")}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:bg-muted"
        >
          <HugeiconsIcon
            icon={open ? ArrowDown01Icon : ArrowRight01Icon}
            strokeWidth={card ? 2 : 1.75}
            aria-hidden
            className={cn("shrink-0 text-muted-foreground", card ? "size-3" : "size-3.5")}
          />
          {icon}
          <span className={cn("font-semibold text-foreground", card ? "text-[13px] leading-4" : "text-sm")}>{title}</span>
          {count !== undefined && count !== null ? <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span> : null}
        </button>
        {aside ? <div className="flex shrink-0 items-center gap-2 text-[13px] text-muted-foreground">{aside}</div> : null}
      </div>
      {open ? <div className={cn("flex min-w-0 flex-col", card ? "pb-1" : "pb-1")}>{children}</div> : null}
    </section>
  );
}
