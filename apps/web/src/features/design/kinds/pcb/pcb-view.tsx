import { useCallback, useEffect, useState } from "react";
import { BoardView } from "./board/board-view";
import { BomView } from "./bom/bom-view";
import { pickedPart, sameSelection, type PcbSelection } from "./model/selection";
import { SchematicView } from "./schematic/schematic-view";
import type { KindViewProps } from "../registry";
import { EmptyState, ErrorState, LoadingState } from "./states";
import { usePcb } from "./use-pcb";

/*
 * A circuit board in Design: Board, Schematic and BOM over one build. The build runs in the
 * design's sandbox (`runner`); this view only draws its result and writes layout.json. The
 * selection is shared, so a part picked in the schematic is the one selected on the board.
 */

/** The event the view sends when it can't switch views itself (no `openView`). */
export const OPEN_KIND_VIEW_EVENT = "otterflo:open-kind-view";

export interface PcbViewProps extends KindViewProps {
  /**
   * PROPOSED for the seam (KindViewProps has no way to change the view yet): switches the file
   * header's view, such as to Code at a build error's line. Without it, "Open Code" sends an
   * `otterflo:open-kind-view` event on window with `{ nodeId, view, file, line }`.
   */
  openView?(view: string, at?: { file: string; line?: number }): void;
}

export function PcbView({ design, view, runner, write, canEdit, narrow, openView, onPicked }: PcbViewProps) {
  const session = usePcb(design, runner, write);
  const [selection, setSelection] = useState<PcbSelection>(null);
  const select = useCallback((next: PcbSelection) => setSelection((prev) => (sameSelection(prev, next) ? prev : next)), []);
  const { result } = session;

  // A selection the circuit no longer has goes.
  useEffect(() => {
    if (!result?.ok || !selection) return;
    const stillThere = selection.kind === "part" ? result.netlist.parts.some((p) => p.ref === selection.ref) : result.netlist.nets.some((n) => n.name === selection.net);
    if (!stillThere) setSelection(null);
  }, [result, selection]);

  // The message box beside it is about the component or the net that is picked.
  useEffect(() => {
    onPicked?.(selection && { parts: [pickedPart(selection, result?.ok ? result.netlist.parts : [])], clear: () => setSelection(null) });
  }, [selection, result, onPicked]);
  useEffect(() => () => onPicked?.(null), [onPicked]);

  const openCode = useCallback(
    (at?: { file: string; line?: number }) => {
      if (openView) openView("code", at);
      else window.dispatchEvent(new CustomEvent(OPEN_KIND_VIEW_EVENT, { detail: { nodeId: design.nodeId, view: "code", ...at } }));
    },
    [openView, design.nodeId],
  );

  if (!result) return <LoadingState />;
  if (!result.ok) return <ErrorState error={result.error} onOpenCode={() => openCode({ file: result.error.file, line: result.error.line })} />;
  if (!result.netlist.parts.length) return <EmptyState onOpenCode={() => openCode({ file: "circuit.js" })} />;

  if (view === "schematic") return <SchematicView netlist={result.netlist} selection={selection} onSelect={select} />;
  if (view === "bom") return <BomView netlist={result.netlist} selection={selection} onSelect={select} narrow={narrow} />;
  return (
    <BoardView
      board={result.board}
      netlist={result.netlist}
      checks={result.checks}
      stats={result.stats}
      session={session}
      runner={runner}
      canEdit={canEdit}
      narrow={narrow}
      selection={selection}
      onSelect={select}
    />
  );
}
