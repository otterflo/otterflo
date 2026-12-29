import { Fragment, useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "../item-cards/item-card";
import { CARD_WORDS } from "../item-cards/records/record-panel";
import { RECORD_ROW, RECORD_WORDS, RecordFacts } from "../item-cards/records/record-row";
import { ROWS_SHOWN, type RecordRow, type RecordSet } from "./record-parse";
import type { RecordSavedFile } from "./record-state";
import { ActionRow, CARD_CLASS, KindIcon, OpenInPlugin, SavedTo, TONE_CLASS } from "./record-bits";

/*
 * Many records of one kind: one card with a table of the fields the person asked about, every row shown
 * up to 50 (then "Show N more"). A click on a row opens its whole text under it. Below the rows are Save
 * as table and Make tasks.
 *
 * Nothing scrolls sideways and nothing is lost where the chat is narrow. As soon as there isn't room for
 * every column beside the others, the table is a list: a row's name on top, and under it each of its other
 * values behind its column's name.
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
  /** Where one of those tasks opens from here. */
  taskLink?: (key: string) => { href: string; onOpen: () => void };
}

type Cells = Pick<RecordSet, "columns" | "rows">;
const cellsOf = (set: Cells, column: number) => set.rows.map((row) => row.cells[column] ?? "");
const average = (numbers: readonly number[]) => numbers.reduce((sum, each) => sum + each, 0) / (numbers.length || 1);
const longest = (lengths: readonly number[]) => lengths.indexOf(Math.max(...lengths));

/** From this length on average a column holds whole texts, and no row is known by one. */
const TEXT = 80;

/**
 * The column a row is known by: the first with words about as long as the longest. What is written
 * without a space (an ID, an address) counts half, so a name goes before it.
 */
export function nameColumn(set: Cells): number {
  const lengths = set.columns.map((_, column) => {
    const length = average(cellsOf(set, column).map((cell) => (cell.includes(" ") ? cell.length : cell.length / 2)));
    return length > TEXT ? 0 : length;
  });
  return Math.max(0, lengths.findIndex((length) => length > 0 && length >= 0.6 * Math.max(...lengths)));
}

/** Numbers, amounts and shares end at the same edge, to compare them. */
const isNumeric = (set: Cells, column: number) => {
  const cells = cellsOf(set, column).filter(Boolean);
  return column > 0 && cells.length > 0 && cells.every((cell) => /^[^\p{L}#]*\d[^\p{L}#]*$/u.test(cell));
};

/** The table's columns: the one with the most in it takes the room the others leave. `width`: what they need in rem, about, with 0.42 for a letter. */
export function tableColumns(set: Cells): { template: string; width: number } {
  const lengths = set.columns.map((_, column) => average(cellsOf(set, column).map((cell) => cell.length)));
  const most = longest(lengths);
  const widths = lengths.map((length, column) => (column === most ? 9.5 : Math.min(9, Math.max(2.5, 0.42 * Math.max(length, set.columns[column]!.length)))));
  return {
    template: lengths.map((_, column) => (column === most ? "minmax(9rem,1fr)" : "fit-content(12rem)")).join(" "),
    width: widths.reduce((sum, width) => sum + width, 0) + 0.75 * (widths.length - 1) + 3,
  };
}

/** An empty name still has to say what the row is: "No subject". */
const noName = (label: string) => (label ? `No ${/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label}` : "Empty");

/** A longer cell is cut after three lines until its row is open. */
const LONG = 90;
const opens = (row: RecordRow) => Boolean(row.body || row.url) || row.cells.some((cell) => cell.length > LONG);

/** How many of the tasks made from the rows are named. */
const NAMED_TASKS = 4;

/** A row's own box, in the table's columns where it is one. */
const LINE = "border-t border-line-subtle px-3 py-2 @min-[32em]/rows:col-span-full @min-[32em]/rows:grid-cols-subgrid";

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
  const id = useId();
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set(openRows));
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [savedBefore] = useState(Boolean(saved));
  const look = useMemo(() => ({ ...tableColumns(set), name: nameColumn(set), numeric: set.columns.map((_, column) => isNumeric(set, column)), opens: set.rows.some(opens) }), [set]);
  const rows = showAll ? set.rows : set.rows.slice(0, ROWS_SHOWN);
  const toggle = (index: number) =>
    setOpened((previous) => {
      const next = new Set(previous);
      if (!next.delete(index)) next.add(index);
      return next;
    });

  const { source } = set;
  const onSave = saved ? null : actions?.onSave;
  const made = actions?.tasks ?? [];
  const makeTasks = made.length ? null : actions?.makeTasks;
  return (
    <div className={CARD_CLASS} data-plugin-record="many">
      <div className={RECORD_ROW}>
        <KindIcon kind={set.kind} />
        <span className={RECORD_WORDS}>
          <span dir="auto" className="min-w-0 flex-auto text-left text-sm font-medium wrap-anywhere text-foreground">
            {set.title}
            <span className="font-normal text-muted-foreground tabular-nums"> {set.total > set.rows.length ? `${set.rows.length} of ${set.total}` : set.total}</span>
          </span>
          <RecordFacts facts={[{ text: source.plugin }, ...(source.account ? [{ text: source.account }] : [])]} whole />
        </span>
      </div>
      {/* The em of its query is this font size, so the table starts at the width these columns need. */}
      <div className="@container/rows min-w-0" style={{ fontSize: `${look.width / 32}rem` }}>
        <div
          role="table"
          aria-label={set.title}
          className="min-w-0 @min-[32em]/rows:grid @min-[32em]/rows:grid-cols-(--columns) @min-[32em]/rows:gap-x-3"
          style={{ "--columns": look.template } as CSSProperties}
        >
          <div role="row" className={cn(LINE, "hidden text-[12px] leading-4 text-muted-foreground @min-[32em]/rows:grid", look.opens && "pr-9")}>
            {set.columns.map((column, index) => (
              <span key={index} role="columnheader" className={cn("min-w-0 wrap-anywhere", look.numeric[index] && "text-right")}>
                {column}
              </span>
            ))}
          </div>
          {rows.map((row, index) => {
            const open = opened.has(index);
            const panel = `${id}-${index}`;
            return (
              <Fragment key={index}>
                <Row set={set} row={row} name={look.name} numeric={look.numeric} open={open} panel={panel} roomForSign={look.opens} onToggle={opens(row) ? () => toggle(index) : undefined} />
                {open && (row.body || row.url) ? (
                  <div role="row" id={panel} className="@min-[32em]/rows:col-span-full">
                    <div role="cell" aria-colspan={set.columns.length} className="flex min-w-0 flex-col gap-2.5 px-3 pt-0.5 pb-3">
                      {row.body ? <div className={CARD_WORDS}>{renderBody(row.body)}</div> : null}
                      {row.url ? (
                        <ActionRow>
                          <OpenInPlugin plugin={source.plugin} url={row.url} main />
                        </ActionRow>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </div>
      {rows.length < set.rows.length ? (
        <div className="border-t border-line-subtle px-1 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
            Show {set.rows.length - rows.length} more
          </Button>
        </div>
      ) : null}
      {set.note ? (
        <p dir="auto" className="border-t border-line-subtle px-3 py-2.5 text-left text-sm/5 wrap-anywhere text-muted-foreground">
          {set.note}
        </p>
      ) : null}
      {onSave || makeTasks || made.length || source.url ? (
        <ActionRow className="border-t border-line-subtle px-3 py-2.5" note={made.length ? <MadeTasks tasks={made} linkOf={actions?.taskLink} /> : null}>
          {onSave ? (
            <Button size="sm" variant="outline" loading={actions?.saving} disabled={actions?.saving} onClick={onSave}>
              Save as table
            </Button>
          ) : null}
          {makeTasks && confirming ? (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={actions?.makingTasks}
                disabled={actions?.makingTasks}
                onClick={() => {
                  makeTasks.run();
                  setConfirming(false);
                }}
                className="h-auto min-h-6 max-w-full shrink py-0.5 wrap-anywhere whitespace-normal"
              >
                Make {set.rows.length === 1 ? "1 task" : `${set.rows.length} tasks`} in {makeTasks.team}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : makeTasks ? (
            <Button size="sm" variant="ghost" loading={actions?.makingTasks} disabled={actions?.makingTasks} onClick={() => setConfirming(true)}>
              Make tasks
            </Button>
          ) : null}
          {source.url ? <OpenInPlugin plugin={source.plugin} url={source.url} main={!actions} /> : null}
        </ActionRow>
      ) : null}
      {saved ? <SavedTo file={saved} justNow={!savedBefore} onOpen={actions?.onOpenSaved ?? undefined} /> : null}
    </div>
  );
}

/** A row: a button lies over all of it when it opens. */
function Row({ set, row, name, numeric, open, panel, roomForSign, onToggle }: { set: RecordSet; row: RecordRow; name: number; numeric: readonly boolean[]; open: boolean; panel: string; roomForSign: boolean; onToggle?: () => void }) {
  // Only what can be opened is cut.
  const cut = onToggle && !open ? "line-clamp-3" : undefined;
  return (
    <div
      role="row"
      data-record-row=""
      className={cn(LINE, "relative flex flex-wrap items-baseline gap-x-3 gap-y-0.5 @min-[32em]/rows:grid", roomForSign && "pr-9", onToggle && "hover:bg-accent has-[:focus-visible]:bg-accent")}
    >
      {row.cells.map((cell, column) => {
        const tone = row.tones[column];
        if (column === name) {
          const words = (
            <span dir="auto" className={cn("block text-left", cut, tone && TONE_CLASS[tone], !cell && "font-normal text-muted-foreground")}>
              {cell || noName(set.columns[column] ?? "")}
            </span>
          );
          return (
            <span key={column} role="cell" className="order-first min-w-0 basis-full text-sm font-medium wrap-anywhere text-foreground @min-[32em]/rows:order-none">
              {onToggle ? (
                <button type="button" aria-expanded={open} aria-controls={open && (row.body || row.url) ? panel : undefined} onClick={onToggle} className="block w-full outline-none after:absolute after:inset-0">
                  {words}
                </button>
              ) : (
                words
              )}
            </span>
          );
        }
        return (
          <span
            key={column}
            role="cell"
            className={cn("min-w-0 text-[12px] leading-4 wrap-anywhere text-foreground tabular-nums @min-[32em]/rows:block @min-[32em]/rows:text-xs", !cell && "hidden", numeric[column] && "@min-[32em]/rows:text-right")}
          >
            <span className={cn("block", cut)}>
              {set.columns[column] ? <span className="text-muted-foreground @min-[32em]/rows:hidden">{set.columns[column]} </span> : null}
              <bdi className={cn(tone && TONE_CLASS[tone])}>{cell}</bdi>
            </span>
          </span>
        );
      })}
      {onToggle ? (
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
          <OpenChevron open={open} />
        </span>
      ) : null}
    </div>
  );
}

/** "Made MKT-12, MKT-13 and 4 more", each one a link to its task. */
function MadeTasks({ tasks, linkOf }: { tasks: readonly string[]; linkOf?: RecordTableActions["taskLink"] }) {
  const named = tasks.slice(0, tasks.length > NAMED_TASKS + 1 ? NAMED_TASKS : tasks.length);
  return (
    <span className={QUIET_LINKS}>
      Made{" "}
      {named.map((key, index) => {
        const link = linkOf?.(key);
        return (
          <Fragment key={key}>
            {index > 0 ? ", " : null}
            {link ? (
              <a href={link.href} onClick={(event) => openHere(event, link.onOpen)} className="outline-none">
                {key}
              </a>
            ) : (
              key
            )}
          </Fragment>
        );
      })}
      {named.length < tasks.length ? ` and ${tasks.length - named.length} more` : null}
    </span>
  );
}
