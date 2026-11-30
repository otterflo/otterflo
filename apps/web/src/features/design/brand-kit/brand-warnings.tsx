import { useMemo, useSyncExternalStore } from "react";
import { checkBrand, type ParsedNode } from "@otterflo/design";
import type { DesignApi } from "../extensions";
import { WarningChip } from "./kit-view";
import { stackChips } from "./chip-layout";
import { swapOp, warningKey, warningLabel } from "./swap";

/*
 * Brand checks on the canvas (W107, contracts/design.md "Checks warn, and never block"): each
 * element with an off-brand font or color gets a dashed outline, and a chip such as "Off-brand
 * font · use Fraunces?" with Swap, which writes the kit's variable in one `styles` operation.
 * Drawn in the artboard's pixels and kept the same size on screen at every zoom. Nothing is
 * blocked: ✕ hides a warning until the design is opened again.
 */

/** Chips show for every warned element on an artboard with at most this many; above it, for the selection. */
const CHIPS_SHOWN = 3;
/** A chip's height and the space between chips, in screen px. */
const CHIP_HEIGHT = 30;
const CHIP_GAP = 6;
/** How far right of the artboard the chips stand, in screen px. */
const CHIP_OFFSET = 24;

const dismissed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function dismiss(key: string) {
  dismissed.add(key);
  version += 1;
  for (const listener of listeners) listener();
}

function useDismissed(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}

export function BrandWarningsOverlay({ api, artboard }: { api: DesignApi; artboard: string }) {
  useDismissed();
  const kit = api.design.kit;
  const board = api.design.artboards.find((item) => item.id === artboard);
  const tree = board?.tree;
  const warnings = useMemo(() => (tree && kit ? checkBrand(tree, kit) : []), [tree, kit]);
  if (!board || !kit) return null;

  const shown = warnings.filter((warning) => !dismissed.has(`${api.design.nodeId}:${warningKey(artboard, warning)}`));
  if (shown.length === 0) return null;

  const selected = new Set(api.selection.artboard === artboard ? api.selection.oids : []);
  const warned = new Set(shown.map((warning) => warning.oid));
  const chipsForAll = warned.size <= CHIPS_SHOWN;
  const scale = 1 / Math.max(api.zoom, 0.02);
  const elements = new Map(walk(board.tree.root).map((node) => [node.oid, node]));
  const boxes = new Map([...warned].map((oid) => [oid, api.measure(artboard, oid)]));
  const width = board.tree.width ?? api.measure(artboard, board.tree.root.oid)?.width ?? 0;

  // Chips stand in a column beside the artboard, each joined to its element by a dashed line.
  const chips = shown
    .filter((warning) => boxes.get(warning.oid) && (chipsForAll || selected.has(warning.oid)))
    .map((warning) => {
      const box = boxes.get(warning.oid)!;
      return { warning, box, anchor: box.y + box.height / 2 };
    });
  const tops = stackChips(
    chips.map((chip) => chip.anchor),
    CHIP_HEIGHT * scale,
    CHIP_GAP * scale,
  );
  const column = width + CHIP_OFFSET * scale;

  return (
    <div className="pointer-events-none absolute inset-0">
      {[...boxes].map(([oid, box]) =>
        box ? (
          <div
            key={oid}
            aria-hidden
            className="absolute"
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
              outline: `${1.5 * scale}px dashed var(--color-warning)`,
              outlineOffset: 2 * scale,
            }}
          />
        ) : null,
      )}
      {chips.length > 0 ? (
        <svg aria-hidden className="absolute top-0 left-0 overflow-visible" width={1} height={1}>
          {chips.map((chip, index) => {
            const middle = tops[index]! + (CHIP_HEIGHT * scale) / 2;
            const bend = width + (CHIP_OFFSET / 2) * scale;
            return (
              <polyline
                key={`${chip.warning.oid}:${chip.warning.kind}:${chip.warning.value}`}
                points={`${chip.box.x + chip.box.width + 2 * scale},${chip.anchor} ${bend},${chip.anchor} ${bend},${middle} ${column},${middle}`}
                fill="none"
                stroke="var(--color-warning)"
                strokeWidth={scale}
                strokeDasharray={`${2 * scale} ${2 * scale}`}
              />
            );
          })}
        </svg>
      ) : null}
      {chips.map((chip, index) => {
        const element = elements.get(chip.warning.oid);
        const op = element ? swapOp({ styles: element.styles, attrs: element.attrs }, chip.warning) : null;
        const key = `${api.design.nodeId}:${warningKey(artboard, chip.warning)}`;
        return (
          <div
            key={key}
            className="pointer-events-auto absolute origin-top-left"
            style={{ left: column, top: tops[index], transform: `scale(${scale})` }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <WarningChip
              label={warningLabel(chip.warning, kit)}
              disabled={api.readOnly}
              onSelect={() => api.select({ artboard, oids: [chip.warning.oid] })}
              onSwap={op && !api.readOnly ? () => api.apply(artboard, [op]) : undefined}
              onDismiss={() => dismiss(key)}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Every element in an artboard, the root included. */
function walk(root: ParsedNode): ParsedNode[] {
  const out: ParsedNode[] = [];
  const visit = (node: ParsedNode) => {
    out.push(node);
    for (const child of node.children) if (child.type === "element") visit(child);
  };
  visit(root);
  return out;
}
