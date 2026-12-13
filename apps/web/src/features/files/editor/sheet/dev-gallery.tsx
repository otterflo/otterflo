import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { cn } from "@otterflo/ui/lib/utils";
import { BoardPair, Specimen } from "@/routes/dev/gallery-kit";
import { diffSheet } from "../../diff";
import type { ReviewControls } from "../file-body";
import { SheetView } from "../sheet-view";
import type { SheetReview } from "./sheet-footer";
import { TableEditor } from "./table-editor";

/*
 * Development only (`/dev/sheets`, registered only in dev builds): a sheet with an agent's changes
 * waiting (First Light, "Chat + CSV"). The changed values in the agent blue, the agent's face on
 * the changed column's header, and the footer: the size, "3 changes" stepping through them, then
 * Rewind and Keep for the person the agent worked for. Someone else sees the marks without the
 * buttons; another agent shows its own logo. The real table, on made-up files, with no backend.
 */

const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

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

/** One file in the editor: the agent's change until Keep, Rewind or an edit, and Reset to see it again. */
function ReviewedTable({
  before,
  after,
  agent,
  name,
  width,
}: {
  before: string[][];
  after: string[][];
  agent: { id: string; name: string };
  name: string;
  width: number;
}) {
  const [value, setValue] = useState(() => toCsv(after));
  const [waiting, setWaiting] = useState(true);
  const [round, setRound] = useState(0);
  const changes = useMemo(() => diffSheet(before, after), [before, after]);
  const controls: ReviewControls = {
    keep: () => setWaiting(false),
    rewind: () => {
      setValue(toCsv(before));
      setWaiting(false);
    },
    keeping: false,
    rewinding: false,
  };
  const review: SheetReview = { agent, count: changes.count, controls };
  return (
    <div className="flex flex-col gap-2" style={{ width }}>
      <SheetFrame name={name}>
        <TableEditor
          key={round}
          name={name}
          value={value}
          delimiter=","
          onChange={(text) => {
            setValue(text);
            setWaiting(false);
          }}
          onSaveNow={() => {}}
          changes={waiting ? changes : null}
          review={waiting ? review : null}
        />
      </SheetFrame>
      {waiting ? null : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setValue(toCsv(after));
            setWaiting(true);
            setRound((count) => count + 1);
          }}
        >
          Show the change again
        </Button>
      )}
    </div>
  );
}

/** The file as the editor panel holds it: a shortcut scope, so ⌘↵ and ⌘⌫ reach the footer. */
function SheetFrame({ name, children, className }: { name: string; children: ReactNode; className?: string }) {
  return (
    <ShortcutScope className={cn("flex h-[640px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background", className)}>
      <div className="flex h-10 shrink-0 items-center px-4 text-sm font-medium text-foreground">{name}</div>
      {children}
    </ShortcutScope>
  );
}

function ChangesBoard() {
  const changes = useMemo(() => diffSheet(INVENTORY_BEFORE, INVENTORY_AFTER), []);
  const others: SheetReview = { agent: OTTERFLO, count: changes.count };
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="Alex Morgan, whose agent it is: Rewind and Keep in the footer">
        <ReviewedTable before={INVENTORY_BEFORE} after={INVENTORY_AFTER} agent={OTTERFLO} name="Inventory.csv" width={600} />
      </Specimen>
      <Specimen label="Sam Taylor, who reads it: the marks and the count">
        <div style={{ width: 560 }}>
          <SheetFrame name="Inventory.csv">
            <SheetView rows={INVENTORY_AFTER} changes={changes} review={others} />
          </SheetFrame>
        </div>
      </Specimen>
    </div>
  );
}

function OtherAgentBoard() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="Claude Code's changes, a new row among them, at the file panel's 500">
        <ReviewedTable before={RATES_BEFORE} after={RATES_AFTER} agent={CLAUDE} name="Rate card.csv" width={500} />
      </Specimen>
      <Specimen label="Nothing waiting: the size only">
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
        <h1 className="text-lg font-semibold">A sheet with an agent's changes: the marks, the footer, Rewind and Keep</h1>
        <div data-shot="changes">
          <BoardPair id="changes" number="01" title="Chat + CSV: Otterflo filled in three quantities" board={ChangesBoard} stacked />
        </div>
        <div data-shot="other">
          <BoardPair id="other" number="02" title="Another agent, and a sheet with nothing waiting" board={OtherAgentBoard} stacked />
        </div>
      </div>
    </div>
  );
}
