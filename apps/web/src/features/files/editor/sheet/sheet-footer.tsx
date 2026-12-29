import { sizeLabel } from "./sheet-size";

/** The line under a table: its size, "18 rows · 5 columns". `rowCount` has the header row in it. */
export function SheetFooter({ rowCount, columnCount }: { rowCount: number; columnCount: number }) {
  const size = sizeLabel(rowCount, columnCount);
  return (
    <div className="flex h-8 shrink-0 items-center gap-2.5 border-t border-border px-4 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
      <span>{size.rows}</span>
      <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-border-focus" />
      <span>{size.columns}</span>
    </div>
  );
}
