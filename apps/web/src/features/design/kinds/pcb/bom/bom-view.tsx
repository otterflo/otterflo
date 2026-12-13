import { refRanges, type Netlist } from "@otterflo/pcb";
import { Button } from "@otterflo/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Copy01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { bomCsv, bomTable, notPopulated } from "../model/bom";
import type { PcbSelection } from "../model/selection";

/*
 * The BOM view: the parts to buy, grouped by value, footprint and MPN, with Copy as CSV. Selecting
 * a row selects its first part on the board.
 */

export function BomView({ netlist, selection, onSelect, narrow }: { netlist: Netlist; selection: PcbSelection; onSelect(selection: PcbSelection): void; narrow: boolean }) {
  const rows = useMemo(() => bomTable(netlist), [netlist]);
  const dnp = useMemo(() => notPopulated(netlist), [netlist]);
  const [copied, setCopied] = useState(false);
  const total = rows.reduce((n, r) => n + r.quantity, 0);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bomCsv(rows));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const selectedRef = selection?.kind === "part" ? selection.ref : null;

  return (
    <div className="h-full min-h-0 w-full overflow-y-auto bg-background">
      <div className={cn("mx-auto flex max-w-[960px] flex-col gap-4", narrow ? "px-4 py-5" : "px-8 py-8")}>
        <header className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="text-md font-semibold">Bill of materials</h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              {rows.length} line{rows.length === 1 ? "" : "s"} · {total} part{total === 1 ? "" : "s"}
            </p>
          </div>
          <Button variant="outline" onClick={() => void copy()} disabled={!rows.length}>
            <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} strokeWidth={1.5} data-icon="inline-start" aria-hidden />
            {copied ? "Copied" : "Copy as CSV"}
          </Button>
        </header>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[22%]">References</TableHead>
                <TableHead className="w-14 text-right">Qty</TableHead>
                <TableHead>Value</TableHead>
                {!narrow ? <TableHead>Footprint</TableHead> : null}
                <TableHead>MPN</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const selected = !!selectedRef && r.refs.includes(selectedRef);
                return (
                  <TableRow key={r.key} data-state={selected ? "selected" : undefined} className={cn("cursor-default", selected && "bg-tint text-selected-foreground hover:bg-tint")} onClick={() => onSelect({ kind: "part", ref: r.refs[0]! })}>
                    <TableCell className="tabular-nums">{r.refsLabel}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.quantity}</TableCell>
                    <TableCell>{r.value || <span className="text-muted-foreground">–</span>}</TableCell>
                    {!narrow ? <TableCell className="text-muted-foreground">{r.footprint}</TableCell> : null}
                    <TableCell className="tabular-nums">{r.mpn || <span className="text-muted-foreground">No MPN</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No parts to buy yet.</p>
        )}
        {dnp.length ? <p className="text-xs text-muted-foreground">Not populated, left off: {refRanges(dnp)}</p> : null}
      </div>
    </div>
  );
}
