import type { DesignOp, ParsedNode } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Tree, TreeAgentDot, TreeRow, TreeRowInput } from "@otterflo/ui/components/tree";
import { Add01Icon, Cancel01Icon, HashtagIcon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { CanvasArtboard, DesignSelection } from "../extensions";
import { LayerIcon } from "./layer-icon";
import { ancestorOids, elementChildren, findNode, layerRows, parentMap } from "./layer-tree";

/*
 * The left panel (W105, W106): the design's artboards with their sizes and a +, then the layers
 * of the artboard in hand as a tree. Layers rename in place (double-click) and reorder by
 * dragging. While an agent sets a layer, its icon turns the agent blue and its row carries the agent's name in gray (no fill: a tint would read as selected).
 */

const LAYER_DRAG = "application/x-otterflo-layer";
const ARTBOARD_DRAG = "application/x-otterflo-artboard";

export interface AgentLayerMark {
  artboard: string | null;
  oids: readonly string[];
  agent: { name: string };
}

export function LayersPanel({
  floating = false,
  artboards,
  sizeOf,
  selection,
  select,
  reveal,
  apply,
  addArtboard,
  reorderArtboards,
  readOnly,
  agentMarks,
  designing,
  created,
  changed,
}: {
  floating?: boolean;
  artboards: readonly CanvasArtboard[];
  sizeOf: (id: string) => { width: number; height: number } | null;
  selection: DesignSelection;
  select: (selection: DesignSelection) => void;
  reveal: (artboard: string, oid?: string | null) => void;
  apply: (artboard: string, ops: DesignOp[]) => void;
  addArtboard: () => void;
  reorderArtboards: (ids: string[]) => void;
  readOnly: boolean;
  agentMarks: readonly AgentLayerMark[];
  designing: ReadonlySet<string>;
  created: ReadonlySet<string>;
  changed: ReadonlySet<string>;
}) {
  const current = artboards.find((artboard) => artboard.id === selection.artboard) ?? artboards[0] ?? null;
  return (
    <aside
      aria-label="Artboards and layers"
      className={cn(
        "flex w-54 max-w-full shrink-0 flex-col gap-0.5 overflow-hidden border-r border-border bg-sidebar px-1.5 pt-1.5",
        floating && "absolute inset-y-0 left-0 z-20 shadow-popover",
      )}
    >
      <ArtboardsSection
        artboards={artboards}
        sizeOf={sizeOf}
        selection={selection}
        select={select}
        reveal={reveal}
        apply={apply}
        addArtboard={addArtboard}
        reorderArtboards={reorderArtboards}
        readOnly={readOnly}
        designing={designing}
        created={created}
        changed={changed}
      />
      {current ? (
        <LayersSection key={current.id} artboard={current} selection={selection} select={select} reveal={reveal} apply={apply} readOnly={readOnly} agentMarks={agentMarks} />
      ) : null}
    </aside>
  );
}

function SectionHeader({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
  return (
    <div className="flex h-6.5 shrink-0 items-center gap-1.5 pr-0.5 pl-2">
      <span className="text-xs font-semibold text-foreground">{title}</span>
      {count !== undefined ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
      <span className="flex-1" />
      {children}
    </div>
  );
}

function IconAction({ label, icon, onClick, disabled }: { label: string; icon: Parameters<typeof HugeiconsIcon>[0]["icon"]; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" className="size-5.5" aria-label={label} onClick={onClick} disabled={disabled} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ArtboardsSection({
  artboards,
  sizeOf,
  selection,
  select,
  reveal,
  apply,
  addArtboard,
  reorderArtboards,
  readOnly,
  designing,
  created,
  changed,
}: {
  artboards: readonly CanvasArtboard[];
  sizeOf: (id: string) => { width: number; height: number } | null;
  selection: DesignSelection;
  select: (selection: DesignSelection) => void;
  reveal: (artboard: string, oid?: string | null) => void;
  apply: (artboard: string, ops: DesignOp[]) => void;
  addArtboard: () => void;
  reorderArtboards: (ids: string[]) => void;
  readOnly: boolean;
  designing: ReadonlySet<string>;
  created: ReadonlySet<string>;
  changed: ReadonlySet<string>;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);

  function onDrop(event: DragEvent, target: string) {
    const dragged = event.dataTransfer.getData(ARTBOARD_DRAG);
    setDropAt(null);
    if (!dragged || dragged === target) return;
    event.preventDefault();
    const ids = artboards.map((artboard) => artboard.id).filter((id) => id !== dragged);
    const after = dropAt?.after ?? false;
    const at = ids.indexOf(target) + (after ? 1 : 0);
    ids.splice(at, 0, dragged);
    reorderArtboards(ids);
  }

  return (
    <section aria-label="Artboards" className="flex max-h-[40%] shrink-0 flex-col">
      <SectionHeader title="Artboards" count={artboards.length}>
        {!readOnly ? <IconAction label="New artboard" icon={Add01Icon} onClick={addArtboard} /> : null}
      </SectionHeader>
      <div role="listbox" aria-label="Artboards" className="flex min-h-0 flex-col overflow-y-auto pb-1">
        {artboards.map((artboard) => {
          const size = sizeOf(artboard.id) ?? { width: artboard.tree.width ?? 0, height: artboard.tree.height ?? 0 };
          const active = selection.artboard === artboard.id;
          const agent = designing.has(artboard.id);
          const name = artboard.tree.name ?? "Artboard";
          return (
            <div
              key={artboard.id}
              role="option"
              aria-selected={active}
              tabIndex={-1}
              draggable={!readOnly && renaming !== artboard.id}
              onDragStart={(event) => {
                event.dataTransfer.setData(ARTBOARD_DRAG, artboard.id);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(ARTBOARD_DRAG)) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                setDropAt({ id: artboard.id, after: event.clientY > box.top + box.height / 2 });
              }}
              onDragLeave={() => setDropAt(null)}
              onDrop={(event) => onDrop(event, artboard.id)}
              onClick={() => {
                select({ artboard: artboard.id, oids: [artboard.tree.root.oid] });
                reveal(artboard.id);
              }}
              onDoubleClick={() => !readOnly && setRenaming(artboard.id)}
              className={cn(
                "relative flex h-6.5 shrink-0 cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none hover:bg-sidebar-accent",
                active && "bg-accent hover:bg-accent",
                agent && "bg-tint text-tint-foreground hover:bg-tint",
              )}
            >
              <HugeiconsIcon icon={HashtagIcon} strokeWidth={1.5} aria-hidden className={cn("size-4 shrink-0", agent ? "text-tint-foreground" : active ? "text-foreground" : "text-muted-foreground")} />
              {renaming === artboard.id ? (
                <RenameField
                  initial={name}
                  onDone={(value) => {
                    setRenaming(null);
                    if (value && value !== name) apply(artboard.id, [{ op: "attrs", oid: artboard.tree.root.oid, attrs: { name: value } }]);
                  }}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{name}</span>
              )}
              {agent ? (
                <HalftoneSea state="working" size="row" label="An agent is designing this" />
              ) : created.has(artboard.id) || changed.has(artboard.id) ? (
                <TreeAgentDot label={created.has(artboard.id) ? "Made by an agent" : "Changed by an agent"} />
              ) : (
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {Math.round(size.width)}×{Math.round(size.height)}
                </span>
              )}
              {dropAt?.id === artboard.id ? (
                <span aria-hidden className={cn("absolute inset-x-1 h-0.5 rounded-full bg-primary", dropAt.after ? "-bottom-px" : "-top-px")} />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type DropZone = { oid: string; place: "before" | "after" | "inside" };

function LayersSection({
  artboard,
  selection,
  select,
  reveal,
  apply,
  readOnly,
  agentMarks,
}: {
  artboard: CanvasArtboard;
  selection: DesignSelection;
  select: (selection: DesignSelection) => void;
  reveal: (artboard: string, oid?: string | null) => void;
  apply: (artboard: string, ops: DesignOp[]) => void;
  readOnly: boolean;
  agentMarks: readonly AgentLayerMark[];
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropZone | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const parents = useMemo(() => parentMap(artboard.tree), [artboard.tree]);
  const selected = selection.artboard === artboard.id ? selection.oids : [];

  // A layer picked on the canvas opens the frames above it and scrolls into view.
  const selectedKey = selected.join(",");
  useEffect(() => {
    if (selected.length === 0) return;
    const above = selected.flatMap((oid) => ancestorOids(parents, oid));
    if (above.some((oid) => !expanded.has(oid))) setExpanded((current) => new Set([...current, ...above]));
    requestAnimationFrame(() => {
      listRef.current?.querySelector(`[data-layer="${CSS.escape(selected[0]!)}"]`)?.scrollIntoView({ block: "nearest" });
    });
  }, [selectedKey, parents]);

  const marks = useMemo(() => {
    const map = new Map<string, string>();
    for (const mark of agentMarks) {
      if (mark.artboard !== artboard.id) continue;
      for (const oid of mark.oids) map.set(oid, mark.agent.name);
    }
    return map;
  }, [agentMarks, artboard.id]);

  // The layer an agent is setting opens into view too (W106).
  const marksKey = [...marks.keys()].join(",");
  useEffect(() => {
    const above = [...marks.keys()].flatMap((oid) => ancestorOids(parents, oid));
    if (above.some((oid) => !expanded.has(oid))) setExpanded((current) => new Set([...current, ...above]));
  }, [marksKey, parents]);

  const rows = useMemo(() => layerRows(artboard.tree, expanded, search ?? ""), [artboard.tree, expanded, search]);

  function toggle(oid: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  }

  function zoneOf(event: DragEvent<HTMLElement>, node: ParsedNode, root: boolean): DropZone["place"] {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientY - box.top) / box.height;
    const container = node.kind === "frame" || node.kind === "artboard";
    if (root) return "inside";
    if (container && ratio > 0.25 && ratio < 0.75) return "inside";
    return ratio < 0.5 ? "before" : "after";
  }

  function onDrop(event: DragEvent, zone: DropZone) {
    const dragged = event.dataTransfer.getData(LAYER_DRAG);
    setDrop(null);
    if (!dragged || dragged === zone.oid) return;
    event.preventDefault();
    // Not into itself or anything inside it.
    if (zone.place === "inside" && (zone.oid === dragged || ancestorOids(parents, zone.oid).includes(dragged))) return;
    if (zone.place !== "inside" && ancestorOids(parents, zone.oid).includes(dragged)) return;
    let parent: string;
    let index: number | undefined;
    if (zone.place === "inside") {
      parent = zone.oid;
    } else {
      parent = parents.get(zone.oid) ?? artboard.tree.root.oid;
      const node = findNode(artboard.tree, parent);
      const siblings = node ? elementChildren(node).map((child) => child.oid).filter((oid) => oid !== dragged) : [];
      index = siblings.indexOf(zone.oid) + (zone.place === "after" ? 1 : 0);
    }
    apply(artboard.id, [{ op: "move", oids: [dragged], parent, index }]);
    select({ artboard: artboard.id, oids: [dragged] });
  }

  return (
    <section aria-label="Layers" className="flex min-h-0 flex-1 flex-col border-t border-border pt-1.5">
      <SectionHeader title="Layers">
        {search === null ? (
          <IconAction label="Find a layer" icon={Search01Icon} onClick={() => setSearch("")} />
        ) : (
          <IconAction label="Close search" icon={Cancel01Icon} onClick={() => setSearch(null)} />
        )}
      </SectionHeader>
      {search !== null ? (
        <div className="px-1 pb-1">
          <input
            autoFocus
            aria-label="Find a layer"
            placeholder="Find a layer"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSearch(null);
            }}
            className="h-6 w-full rounded-sm border border-border bg-background px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-border-focus"
          />
        </div>
      ) : null}
      <Tree ref={listRef} aria-label={`Layers of ${artboard.tree.name ?? "the artboard"}`} className="min-h-0 flex-1 overflow-y-auto pb-6">
        {rows.map((row) => {
          const node = row.node;
          const isSelected = selected.includes(node.oid);
          const agent = marks.get(node.oid);
          const root = row.depth === 0;
          const zone = drop?.oid === node.oid ? drop.place : null;
          return (
            <TreeRow
              key={node.oid}
              data-layer={node.oid}
              depth={row.depth}
              expanded={row.expandable && !root ? row.expanded : root && row.expandable ? true : undefined}
              selected={isSelected}
              dropTarget={zone === "inside"}
              strong={root}
              icon={<LayerIcon node={node} className={agent && !isSelected ? "text-agent" : undefined} />}
              className="relative"
              draggable={!readOnly && !root && renaming !== node.oid}
              onDragStart={(event: DragEvent<HTMLDivElement>) => {
                event.dataTransfer.setData(LAYER_DRAG, node.oid);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event: DragEvent<HTMLDivElement>) => {
                if (!event.dataTransfer.types.includes(LAYER_DRAG)) return;
                event.preventDefault();
                const place = zoneOf(event, node, root);
                if (drop?.oid !== node.oid || drop.place !== place) setDrop({ oid: node.oid, place });
              }}
              onDragLeave={() => setDrop(null)}
              onDrop={(event: DragEvent<HTMLDivElement>) => onDrop(event, { oid: node.oid, place: zoneOf(event, node, root) })}
              onDragEnd={() => setDrop(null)}
              onToggle={row.expandable && !root ? () => toggle(node.oid) : undefined}
              onClick={(event: React.MouseEvent) => {
                if (event.shiftKey && selection.artboard === artboard.id) {
                  const oids = selected.includes(node.oid) ? selected.filter((oid) => oid !== node.oid) : [...selected, node.oid];
                  select({ artboard: artboard.id, oids });
                } else {
                  select({ artboard: artboard.id, oids: [node.oid] });
                }
                reveal(artboard.id, node.oid);
              }}
              onDoubleClick={() => !readOnly && setRenaming(node.oid)}
            >
              {renaming === node.oid ? (
                <RenameField
                  initial={node.label}
                  tree
                  onDone={(value) => {
                    setRenaming(null);
                    if (value !== null && value !== node.label) apply(artboard.id, [{ op: "attrs", oid: node.oid, attrs: { name: value || null } }]);
                  }}
                />
              ) : (
                <>
                  <span className={cn("truncate", agent && "shrink-0 basis-auto max-w-[62%]")}>{node.label}</span>
                  {agent ? <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground">{agent}</span> : null}
                </>
              )}
              {zone === "before" || zone === "after" ? (
                <span aria-hidden className={cn("absolute inset-x-1 h-0.5 rounded-full bg-primary", zone === "after" ? "-bottom-px" : "-top-px")} style={{ left: 4 + row.depth * 16 }} />
              ) : null}
            </TreeRow>
          );
        })}
      </Tree>
    </section>
  );
}

/** Renaming in place: Enter or leaving saves, Esc cancels. An empty name goes back to the made-up one. */
function RenameField({ initial, onDone, tree = false }: { initial: string; onDone: (value: string | null) => void; tree?: boolean }) {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value === null ? null : value.trim());
  };
  const props = {
    autoFocus: true,
    defaultValue: initial,
    "aria-label": "Name",
    onClick: (event: React.MouseEvent) => event.stopPropagation(),
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onBlur: (event: React.FocusEvent<HTMLInputElement>) => finish(event.currentTarget.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(event.currentTarget.value);
      if (event.key === "Escape") finish(null);
    },
  };
  if (tree) return <TreeRowInput {...props} />;
  return (
    <input
      {...props}
      spellCheck={false}
      className="h-5 min-w-0 flex-1 rounded-[4px] border border-border-focus bg-background px-1 text-sm text-foreground outline-none"
    />
  );
}
