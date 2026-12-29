import { useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { FoldLine } from "./fold-line";
import type { Did } from "./page-change";
import { isFold, type SheetCell, type SheetChange, type SheetRow } from "./sheet-change";

/** So many rows are drawn at once, and so many more each time someone asks. */
const SOME = 200;

const SIGN = { removed: "\u2212", added: "+" } as const;
const SAID = { removed: "Removed: ", added: "Added: " } as const;
const GROUND = { removed: "bg-diff-removed", added: "bg-diff-added" } as const;
const INK = { removed: "text-tag-red-foreground", added: "text-tag-green-foreground" } as const;
const CHIP = {
  removed: "bg-tag-red text-tag-red-foreground line-through",
  added: "bg-tag-green text-tag-green-foreground no-underline forced-colors:underline",
} as const;

/** A change drawn as the sheet (./sheet-change.ts): every column, and the rows around what changed. */
export function SheetChangeView({ change, label }: { change: SheetChange; label: string }) {
  const { head, columns, rows } = change;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [most, setMost] = useState(SOME);
  const all = rows.flatMap((row) => (isFold(row) ? [row, ...(open.has(row.key) ? row.folded : [])] : [row]));
  const wide = columns.length + 2;
  const turn = (key: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="w-fit max-w-full overflow-x-auto rounded-xl border border-line-raised bg-card">
      <table aria-label={label} className="border-separate border-spacing-0 text-sm">
        {head ? (
          <thead>
            <tr className="[&>*]:sticky [&>*]:top-0 [&>*]:bg-muted">
              <Gutter row={head} />
              {head.cells.map((cell, index) => (
                <th key={index} scope="col" className={cn(CELL, "text-left font-semibold", ground(columns[index]))}>
                  <Cell cell={cell} />
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {all.slice(0, most).map((row) =>
            isFold(row) ? (
              <tr key={row.key}>
                <td colSpan={wide} className="border-t border-line-subtle p-0 first:[tr:first-child>&]:border-t-0">
                  <FoldLine isOpen={open.has(row.key)} onTurn={() => turn(row.key)} className="sticky left-0 w-full rounded-none">
                    {`${row.folded.length} rows, not in this change`}
                  </FoldLine>
                </td>
              </tr>
            ) : (
              <tr key={row.key}>
                <Gutter row={row} />
                {row.cells.map((cell, index) => (
                  <td key={index} className={cn(CELL, ground(row.change ?? columns[index]), (row.change ?? columns[index]) === "removed" && "line-through")}>
                    <Cell cell={cell} />
                  </td>
                ))}
              </tr>
            ),
          )}
        </tbody>
      </table>
      {all.length > most ? (
        <button
          type="button"
          onClick={() => setMost((now) => now + SOME * 2)}
          className="sticky left-0 flex h-8 w-full items-center border-t border-line-subtle px-3 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
        >
          {(all.length - most).toLocaleString("en-US")} more
        </button>
      ) : null}
    </div>
  );
}

const CELL = "h-8 max-w-[360px] min-w-[72px] border-t border-l border-line-subtle px-2.5 align-middle [thead_&]:border-t-0";
const ground = (change: Did | null | undefined) => (change ? GROUND[change] : undefined);

/** The sign of a row that came or went, and its number. */
function Gutter({ row }: { row: SheetRow }) {
  const { change, number } = row;
  return (
    <>
      <td className={cn("h-8 w-7 min-w-7 border-t border-line-subtle text-center font-semibold [thead_&]:border-t-0", change && [GROUND[change], INK[change]])}>
        {change ? (
          <>
            <span aria-hidden>{SIGN[change]}</span>
            <span className="sr-only">{SAID[change]}</span>
          </>
        ) : null}
      </td>
      <td className={cn("h-8 border-t border-line-subtle pr-2.5 text-right text-[12px] text-line-number tabular-nums select-none [thead_&]:border-t-0", ground(change))}>{number}</td>
    </>
  );
}

function Cell({ cell }: { cell: SheetCell }) {
  if (typeof cell === "string") {
    return (
      <span dir="auto" title={cell.length > 40 ? cell : undefined} className="block truncate">
        {cell}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1">
      {(["removed", "added"] as const).map((mark) => {
        const text = mark === "removed" ? cell.before : cell.after;
        const Chip = mark === "removed" ? "del" : "ins";
        return text.trim() === "" ? null : (
          <Chip key={mark} dir="auto" title={text.length > 20 ? text : undefined} className={cn("min-w-0 truncate rounded-sm px-1.5 py-px font-normal", CHIP[mark])}>
            <span className="sr-only select-none">{SAID[mark]}</span>
            {text}
          </Chip>
        );
      })}
    </span>
  );
}
