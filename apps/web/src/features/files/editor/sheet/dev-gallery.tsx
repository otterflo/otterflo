import { useMemo, useState, type ReactNode } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { cn } from "@otterflo/ui/lib/utils";
import { BoardPair, Specimen } from "@/routes/dev/gallery-kit";
import { changedCells } from "@/features/changes/last-change";
import { SheetView } from "../sheet-view";
import { TableEditor } from "./table-editor";

/*
 * Development only (`/dev/sheets`, registered only in dev builds): a sheet with what an agent changed
 * last, a bar beside the number of each row, to edit and to read; a new row; and a sheet nobody else
 * changed. The real table, on made-up files, with no backend.
 */

const HEADER = ["SKU", "Item", "Finish", "On hand", "Reorder"];
const STOCK: Array<[string, string, string, number]> = [
  ["DN-01", "Dinner plate", "Oat", 16],
  ["DN-02", "Dinner plate", "Moss", 56],
  ["DN-03", "Dinner plate", "Ink", 64],
  ["PA-01", "Pasta bowl", "Oat", 48],
  ["PA-02", "Pasta bowl", "Moss", 24],
  ["PA-03", "Pasta bowl", "Ink", 71],
  ["SR-01", "Serving platter", "Oat", 52],
  ["SR-02", "Serving platter", "Moss", 43],
  ["SR-03", "Serving platter", "Ink", 28],
  ["SL-01", "Side plate", "Oat", 84],
  ["SL-02", "Side plate", "Moss", 75],
  ["SL-03", "Side plate", "Ink", 61],
  ["MG-01", "Coffee mug", "Oat", 95],
  ["MG-02", "Coffee mug", "Moss", 82],
  ["MG-03", "Coffee mug", "Ink", 66],
  ["LN-01", "Linen napkin", "Flax", 128],
  ["LN-02", "Linen napkin", "Moss", 86],
  ["LN-03", "Linen napkin", "Ink", 90],
];
/** What the agent filled in: three pieces under 40 on hand, back up to 40. */
const REORDER: Record<string, number> = { "DN-01": 24, "PA-02": 16, "SR-03": 12 };

const INVENTORY_BEFORE = [HEADER, ...STOCK.map(([sku, item, finish, onHand]) => [sku, item, finish, String(onHand), "0"])];
const INVENTORY_AFTER = [HEADER, ...STOCK.map(([sku, item, finish, onHand]) => [sku, item, finish, String(onHand), String(REORDER[sku] ?? 0)])];

const RATES_BEFORE = [
  ["Service", "Hours", "Rate"],
  ["Brand workshop", "6", "180"],
  ["Product shoot", "8", "150"],
  ["Caption pack", "4", "90"],
];
const RATES_AFTER = [
  ["Service", "Hours", "Rate"],
  ["Brand workshop", "6", "195"],
  ["Product shoot", "8", "165"],
  ["Caption pack", "4", "90"],
  ["Gift guide layout", "5", "140"],
];

const toCsv = (rows: readonly (readonly string[])[]) => rows.map((row) => row.join(",")).join("\n");

/** One file in the editor, with the bars until somebody writes in it. */
function ChangedTable({ before, after, label, name, width }: { before: string[][]; after: string[][]; label: string; name: string; width: number }) {
  const [value, setValue] = useState(() => toCsv(after));
  const change = useMemo(() => ({ sheet: changedCells(before, after), label }), [before, after, label]);
  return (
    <div style={{ width }}>
      <SheetFrame name={name}>
        <TableEditor name={name} value={value} delimiter="," onChange={setValue} onSaveNow={() => {}} change={value === toCsv(after) ? change : null} />
      </SheetFrame>
    </div>
  );
}

/** The file as the editor panel holds it. */
function SheetFrame({ name, children, className }: { name: string; children: ReactNode; className?: string }) {
  return (
    <ShortcutScope className={cn("flex h-[640px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background", className)}>
      <div className="flex h-10 shrink-0 items-center px-4 text-sm font-medium text-foreground">{name}</div>
      {children}
    </ShortcutScope>
  );
}

function ChangesBoard() {
  const change = useMemo(() => ({ sheet: changedCells(INVENTORY_BEFORE, INVENTORY_AFTER), label: "Changed by Otterflo at 8:49 AM" }), []);
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="To edit">
        <ChangedTable before={INVENTORY_BEFORE} after={INVENTORY_AFTER} label="Changed by Otterflo at 8:49 AM" name="Inventory.csv" width={600} />
      </Specimen>
      <Specimen label="To read">
        <div style={{ width: 560 }}>
          <SheetFrame name="Inventory.csv">
            <SheetView rows={INVENTORY_AFTER} change={change} />
          </SheetFrame>
        </div>
      </Specimen>
    </div>
  );
}

function OtherBoard() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="Two prices and a new row, beside a chat">
        <ChangedTable before={RATES_BEFORE} after={RATES_AFTER} label="Changed by Claude Code on Sunday at 4:40 PM" name="Rate card.csv" width={500} />
      </Specimen>
      <Specimen label="Nobody else changed it">
        <div style={{ width: 500 }}>
          <SheetFrame name="Rate card.csv">
            <SheetView rows={RATES_BEFORE} />
          </SheetFrame>
        </div>
      </Specimen>
    </div>
  );
}

export function SheetsGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-10">
        <h1 className="text-lg font-semibold">A sheet, and what changed last in it</h1>
        <div data-shot="changes">
          <BoardPair id="changes" number="01" title="Otterflo filled in three quantities" board={ChangesBoard} stacked />
        </div>
        <div data-shot="other">
          <BoardPair id="other" number="02" title="A new row, and a sheet nobody else changed" board={OtherBoard} stacked />
        </div>
      </div>
    </div>
  );
}
