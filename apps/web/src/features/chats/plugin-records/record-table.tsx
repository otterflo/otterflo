import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ROWS_SHOWN, type RecordSet } from "./record-parse";
import type { RecordSavedFile } from "./record-state";
import { ActionRow, CARD_CLASS, countLabel, OpenInPlugin, SourceStrip, TONE_CLASS } from "./record-bits";

/*
 * Many records of one kind (Paper "Chat · Record cards library", board 06, "Many records"): one
 * card with a table of the fields the person asked about, every row shown up to 50 (then "Show N
 * more"). A row is 36px with a chevron; clicking it opens its full text beneath. A footer bar
 * holds Save as table and Make tasks, and says how many there are.
 *
 * The rows share one grid (subgrid), so columns line up: the column with the longest text takes
 * the room left, the others fit their content up to 200px; the last column is right-aligned, as
 * dates and amounts usually are.
 */

export interface RecordTableActions {
  onSave: (() => void) | null;
  onOpenSaved: ((file: RecordSavedFile) => void) | null;
  /** Makes one task per row; `team` says where, for the confirm. */
  makeTasks: { team: string; run: () => void } | null;
  saving: boolean;
  makingTasks: boolean;
  /** Keys of the tasks already made from these rows. */
  tasks: readonly string[];
}

/** The column whose cells are longest on average: it takes the room the others leave. */
export function flexColumn(set: Pick<RecordSet, "columns" | "rows">): number {
  let best = 0;
  let bestLength = -1;
  set.columns.forEach((_, index) => {
    const length = set.rows.reduce((sum, row) => sum + (row.cells[index]?.length ?? 0), 0);
    if (length > bestLength) {
      best = index;
      bestLength = length;
    }
  });
  return best;
}

export function RecordTable({
  set,
  saved,
  actions,
  renderBody,
  openRows,
}: {
  set: RecordSet;
  saved: RecordSavedFile | null;
  actions: RecordTableActions | null;
  renderBody: (markdown: string) => ReactNode;
  /** Rows open at first, by index (the gallery's). */
  openRows?: readonly number[];
}) {
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set(openRows));
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const flex = useMemo(() => flexColumn(set), [set]);
  const template: CSSProperties = {
    // The chevron's lane, 14px, after the rows' 10px left padding: a subgrid item's padding takes room from its edge tracks.
    gridTemplateColumns: ["24px", ...set.columns.map((_, index) => (index === flex ? "minmax(0,1fr)" : "fit-content(200px)"))].join(" "),
  };
  const rows = showAll ? set.rows : set.rows.slice(0, ROWS_SHOWN);
  const hidden = set.rows.length - rows.length;
  const last = set.columns.length - 1;
  const withText = set.rows.some((row) => row.body || row.url);
  const toggle = (index: number) =>
    setOpened((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  const cellClass = (index: number) => cn("min-w-0 truncate", index === last && last > 0 && "text-right");

  const summary =
    actions?.tasks.length
      ? `Made ${actions.tasks.join(", ")}`
      : `${countLabel(set.total, set.title)}${set.total > set.rows.length ? ` · ${set.rows.length} here` : ""}${withText ? " · click one for its full text" : ""}`;

  return (
    <div className={CARD_CLASS} data-plugin-record="many">
      <SourceStrip source={set.source} kind={set.kind} place={set.title} saved={saved} onOpenSaved={actions?.onOpenSaved ?? undefined} />
      <div className="grid min-w-0 gap-x-2" style={template}>
        <div className="col-span-full grid h-8 grid-cols-subgrid items-center border-b border-border pr-3 pl-2.5 text-[12px] leading-4 text-muted-foreground">
          <span />
          {set.columns.map((column, index) => (
            <span key={index} className={cellClass(index)}>
              {column}
            </span>
          ))}
        </div>
        {rows.map((row, index) => {
          const open = opened.has(index);
          const expandable = Boolean(row.body || row.url);
          return (
            <div key={index} className="col-span-full grid grid-cols-subgrid border-b border-border/70 last:border-b-0">
              <RowLine expandable={expandable} open={open} onToggle={() => toggle(index)}>
                <span className="flex justify-center text-muted-foreground">
                  {expandable ? <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" /> : null}
                </span>
                {row.cells.map((cell, column) => (
                  <span
                    key={column}
                    title={cell}
                    className={cn(cellClass(column), row.tones[column] ? TONE_CLASS[row.tones[column]!] : column === 0 ? "text-muted-foreground" : column === flex ? "text-foreground" : "text-foreground/80")}
                  >
                    {cell}
                  </span>
                ))}
              </RowLine>
              {open ? (
                // 5px on top + the 9px under the 36px row's 18px line = 14px, the same as the bottom.
                <div className="col-span-full flex min-w-0 flex-col gap-2 pt-[5px] pr-3.5 pb-3.5 pl-8">
                  {row.body ? renderBody(row.body) : null}
                  {row.url ? (
                    <ActionRow>
                      <OpenInPlugin plugin={set.source.plugin} url={row.url} />
                    </ActionRow>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {hidden > 0 ? (
        <div className="border-t border-border px-2.5 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
            Show {hidden} more
          </Button>
        </div>
      ) : null}
      {set.note ? <p className="border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">{set.note}</p> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-muted/60 px-3.5 py-2.5">
        {actions?.onSave && !saved ? (
          <Button size="sm" loading={actions.saving} disabled={actions.saving} onClick={actions.onSave}>
            Save as table
          </Button>
        ) : null}
        {actions?.onOpenSaved && saved ? (
          <Button size="sm" variant="ghost" onClick={() => actions.onOpenSaved?.(saved)}>
            Open saved table
          </Button>
        ) : null}
        {actions?.makeTasks && !actions.tasks.length ? (
          confirming ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                loading={actions.makingTasks}
                disabled={actions.makingTasks}
                onClick={() => {
                  actions.makeTasks?.run();
                  setConfirming(false);
                }}
              >
                Make {set.rows.length} tasks in {actions.makeTasks.team}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" loading={actions.makingTasks} disabled={actions.makingTasks} onClick={() => setConfirming(true)}>
              Make tasks
            </Button>
          )
        ) : null}
        {set.source.url ? <OpenInPlugin plugin={set.source.plugin} url={set.source.url} /> : null}
        <span className="min-w-2 flex-1" />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
      </div>
    </div>
  );
}

/** A row's line: a button that opens its text when it has some, else just the line. */
function RowLine({ expandable, open, onToggle, children }: { expandable: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  const className = "col-span-full grid h-9 grid-cols-subgrid items-center pr-3 pl-2.5 text-left text-xs";
  if (!expandable) return <div className={className}>{children}</div>;
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn(className, "outline-none hover:bg-accent/60 focus-visible:bg-accent/60")}>
      {children}
    </button>
  );
}
