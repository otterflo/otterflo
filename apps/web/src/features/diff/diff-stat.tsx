import { cn } from "@otterflo/ui/lib/utils";
import { count } from "./model";

/**
 * "+22 −4" (contracts/git-changes.md, "The shared DiffView"): additions in the success color,
 * deletions in the destructive one, 12px medium. A side that is 0 is left out, unless `zeros`
 * asks for it in a quiet gray (G1's file rows line up their columns that way). `columns` gives each
 * side a fixed width, right-aligned, so a list's numbers form lanes.
 */
export function DiffStat({
  additions,
  deletions,
  zeros = false,
  columns = false,
  size = "sm",
  className,
}: {
  additions: number;
  deletions: number;
  zeros?: boolean;
  columns?: boolean;
  /** `sm`: 12px; `md`: 13px (a card's or a toolbar's totals). */
  size?: "sm" | "md";
  className?: string;
}) {
  const text = size === "md" ? "text-xs" : "text-[12px] leading-4";
  const quiet = "text-[#A3AAB8] dark:text-muted-foreground";
  const label = `${count(additions)} ${additions === 1 ? "line" : "lines"} added, ${count(deletions)} removed`;
  return (
    <span aria-label={label} title={label} className={cn("inline-flex shrink-0 items-center gap-1.5 font-medium whitespace-nowrap tabular-nums", text, className)}>
      {additions > 0 || zeros ? (
        <span aria-hidden className={cn(additions > 0 ? "text-success" : quiet, columns && "w-9 text-right")}>
          +{count(additions)}
        </span>
      ) : null}
      {deletions > 0 || zeros ? (
        <span aria-hidden className={cn(deletions > 0 ? "text-destructive" : quiet, columns && "w-7 text-right")}>
          −{count(deletions)}
        </span>
      ) : null}
    </span>
  );
}
