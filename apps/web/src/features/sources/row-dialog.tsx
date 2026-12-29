import { useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FactList } from "@otterflo/ui/components/fact-list";
import { AiChat02Icon, ArrowDown01Icon, ArrowUp01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { QueryResult } from "./api";
import { MaskedIcon } from "./source-bits";
import { cellText } from "./table-query";

/** What a value says when there is all the room for it: as it is, with its line breaks, and an object line by line. */
function wholeText(value: unknown): string | null {
  return value !== null && typeof value === "object" ? JSON.stringify(value, null, 2) : cellText(value);
}

/** One row with every value whole, which its cells in the table have no room for. */
export function RowDialog({
  result,
  row,
  nameOf,
  onRow,
  onClose,
  onAsk,
}: {
  result: QueryResult;
  /** Which one, or null while none is open. */
  row: number | null;
  /** What a row is called: "contacts 4821". */
  nameOf: (row: number) => string;
  onRow: (row: number) => void;
  onClose: () => void;
  onAsk: (row: number) => void;
}) {
  // It keeps its words while it closes.
  const shown = useRef(0);
  if (row !== null) shown.current = row;
  const at = shown.current;
  const values = result.rows[at];
  return (
    <Dialog open={row !== null && Boolean(values)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{nameOf(at)}</DialogTitle>
        </DialogHeader>
        <div key={at} tabIndex={0} role="group" aria-label="Its values" className="-mx-1 max-h-[min(60vh,600px)] overflow-y-auto rounded-sm px-1 outline-none">
          <FactList
            rows={(values ?? []).map((value, index) => {
              const column = result.columns[index];
              const text = wholeText(value);
              return {
                label: column?.name ?? "?column?",
                value:
                  text === null || text === "" ? (
                    <span className="text-muted-foreground">{text === null ? "null" : "empty"}</span>
                  ) : column?.masked ? (
                    <span className="text-muted-foreground">
                      {text} <MaskedIcon className="ml-1 inline size-3 align-[-1px]" label="Masked for you" />
                    </span>
                  ) : (
                    <span className="whitespace-pre-wrap">{text}</span>
                  ),
              };
            })}
          />
        </div>
        <DialogFooter>
          <div className="flex items-center gap-0.5 sm:mr-auto">
            <Button variant="ghost" size="icon" aria-label="Row above" disabled={at === 0} onClick={() => onRow(at - 1)}>
              <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.75} />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Row below" disabled={at >= result.rows.length - 1} onClick={() => onRow(at + 1)}>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
            </Button>
          </div>
          <Button variant="outline" onClick={() => onAsk(at)}>
            <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.75} data-icon="inline-start" />
            Ask about this row
          </Button>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
