import { useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { cn } from "@otterflo/ui/lib/utils";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import type { IconTeam } from "@/features/icons/team-look";
import { moveAmongRows } from "./panel-keys";
import { TeamBoxesLoading } from "./panel-state";
import { TeamRowsBox } from "./team-box";

/*
 * The rows of an activity's side panel section (2026-12-08): the same rows, icons, meta slot and
 * keys as Home's tree (features/files/explorer.tsx), for things that aren't files on their own:
 * Tasks' boards and projects, routines, the Inbox's teamspaces, plugins. A row with `children` opens
 * and closes like a folder. A team folder's row and what is in it sit in a box of the team's color.
 */

export interface PanelNode {
  /** Unique in its tree: `team:<id>`, `project:<id>`, `design:<id>`. */
  key: string;
  label: string;
  icon: ReactNode;
  /** The meta at the row's right edge: a count, "Shared". */
  meta?: ReactNode;
  /** A teamspace: medium. */
  strong?: boolean;
  /** The team a row at the top stands for: it and the rows in it sit in a box of the team's color. */
  team?: IconTeam;
  /** Nothing of this kind in it: gray, as the Guide's empty notes. */
  muted?: boolean;
  selected?: boolean;
  /** What a click on its name does. Left out on a row with children: it opens and closes. */
  onOpen?: () => void;
  /** Rows inside it; a row with them (even none) has a chevron. */
  children?: PanelNode[];
  /** Shown, gray, inside an open row with no children: "Nothing yet". */
  empty?: string;
  /**
   * A small gray label with a hairline to the row's end ("Projects", "Not in a project") over the
   * rows after it: not a row, so it can't be clicked or focused.
   */
  heading?: boolean;
  title?: string;
}

/** A visible line of the tree: a row at its depth, or an open row's gray "Nothing yet". */
export type PanelLine =
  | { type: "node"; node: PanelNode; depth: number; parent: string | null }
  | { type: "empty"; key: string; text: string; depth: number }
  | { type: "heading"; key: string; text: string; depth: number };

/** The lines on screen: rows depth first, inside open rows only. */
export function visibleLines(nodes: readonly PanelNode[], open: ReadonlySet<string>): PanelLine[] {
  const lines: PanelLine[] = [];
  const visit = (node: PanelNode, depth: number, parent: string | null) => {
    if (node.heading) {
      lines.push({ type: "heading", key: node.key, text: node.label, depth });
      return;
    }
    lines.push({ type: "node", node, depth, parent });
    if (!node.children || !open.has(node.key)) return;
    if (node.children.length === 0) {
      if (node.empty) lines.push({ type: "empty", key: `${node.key}:empty`, text: node.empty, depth: depth + 1 });
      return;
    }
    for (const child of node.children) visit(child, depth + 1, node.key);
  };
  for (const node of nodes) visit(node, 0, null);
  return lines;
}

/** The lines by team folder, for the box around each. Lines at the top that are no team's stay together (`team` null). */
export function linesByTeam(lines: readonly PanelLine[]): { key: string; team: IconTeam | null; lines: PanelLine[] }[] {
  const groups: { key: string; team: IconTeam | null; lines: PanelLine[] }[] = [];
  for (const line of lines) {
    const key = line.type === "node" ? line.node.key : line.key;
    const team = line.type === "node" && line.depth === 0 ? (line.node.team ?? null) : null;
    const last = groups.at(-1);
    if (team) groups.push({ key, team, lines: [line] });
    else if (last && (line.depth > 0 || last.team === null)) last.lines.push(line);
    else groups.push({ key, team: null, lines: [line] });
  }
  return groups;
}

/** The keys of every row with children: Expand all. */
export function expandableKeys(nodes: readonly PanelNode[]): string[] {
  const keys: string[] = [];
  const visit = (node: PanelNode) => {
    if (!node.children) return;
    keys.push(node.key);
    node.children.forEach(visit);
  };
  nodes.forEach(visit);
  return keys;
}

/**
 * Which rows are open in an activity's panel, on this device (as Home's folders are): until the
 * person opens or closes one, `defaults` (each activity's: its teamspaces with something in them).
 * One store per key, so the panel's ··· (Expand all) and its section stay in step.
 */
export function usePanelOpen(activity: string, workspaceId: string, defaults: readonly string[]): [ReadonlySet<string>, (key: string, open: boolean) => void, (keys: string[]) => void] {
  const key = personKey(`otterflo.${activity}.${workspaceId}.panel-open`);
  const stored = useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    () => readOpen(key),
    () => readOpen(key),
  );
  const open = useMemo(() => new Set(stored ?? defaults), [stored, defaults]);
  const set = (row: string, value: boolean) => {
    const current = new Set(readOpen(key) ?? defaults);
    if (value) current.add(row);
    else current.delete(row);
    writeOpen(key, [...current]);
  };
  return [open, set, (keys) => writeOpen(key, keys)];
}

const openListeners = new Set<() => void>();
const openCache = new Map<string, string[] | null>();
function readOpen(key: string): string[] | null {
  if (!openCache.has(key)) openCache.set(key, readStored<string[] | null>(key, null, isOpenList));
  return openCache.get(key) ?? null;
}
function writeOpen(key: string, keys: string[]) {
  openCache.set(key, keys);
  writeStored(key, keys);
  for (const listener of openListeners) listener();
}

const isOpenList = (value: unknown): value is string[] | null => value === null || isStringArray(value);

/**
 * A tree of panel rows. Keys as in Home's tree: ↑ ↓ Home End move, over the last row into the section
 * after it, → opens a row or goes into it, ← closes it or goes to its parent, Enter and Space open. One
 * row takes Tab at a time.
 */
export function PanelTree({
  nodes,
  open,
  onToggle,
  label,
  loading = false,
}: {
  nodes: readonly PanelNode[];
  open: ReadonlySet<string>;
  onToggle: (key: string, open: boolean) => void;
  /** The tree's name for screen readers: "Teamspaces". */
  label: string;
  /** Its team folders are on their way: gray boxes in their place. */
  loading?: boolean;
}) {
  const lines = useMemo(() => visibleLines(nodes, open), [nodes, open]);
  const rows = lines.filter((line): line is Extract<PanelLine, { type: "node" }> => line.type === "node");
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const selectedKey = rows.find((row) => row.node.selected)?.node.key;
  const currentFocus =
    focusKey && rows.some((row) => row.node.key === focusKey) ? focusKey : selectedKey ?? rows[0]?.node.key ?? null;

  const focusRow = (key: string | null | undefined) => {
    if (!key) return;
    setFocusKey(key);
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)?.focus());
  };

  const activate = (node: PanelNode) => {
    setFocusKey(node.key);
    if (node.onOpen) {
      node.onOpen();
      if (node.children && !open.has(node.key)) onToggle(node.key, true);
    } else if (node.children) onToggle(node.key, !open.has(node.key));
  };

  const rowKeyAt = (event: { target: EventTarget }) => (event.target as HTMLElement).closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
  /** The row that has the focus is the one Tab comes back to. */
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const key = rowKeyAt(event);
    if (key) setFocusKey(key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (moveAmongRows(event)) return;
    const key = rowKeyAt(event);
    const index = rows.findIndex((row) => row.node.key === key);
    const row = rows[index];
    if (!row) return;
    const { node } = row;
    switch (event.key) {
      case "ArrowRight":
        if (!node.children) return;
        event.preventDefault();
        if (!open.has(node.key)) onToggle(node.key, true);
        else if (rows[index + 1]?.parent === node.key) focusRow(rows[index + 1]!.node.key);
        return;
      case "ArrowLeft":
        event.preventDefault();
        if (node.children && open.has(node.key)) onToggle(node.key, false);
        else focusRow(row.parent);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        activate(node);
        return;
    }
  };

  if (loading) {
    return (
      <div className="px-2">
        <TeamBoxesLoading label={`Loading ${label.toLowerCase()}`} />
      </div>
    );
  }

  const drawLine = (line: PanelLine): ReactNode =>
    line.type === "heading" ? (
      <TreeHeading key={line.key} depth={line.depth}>
        {line.text}
      </TreeHeading>
    ) : line.type === "empty" ? (
      <TreeRow key={line.key} depth={line.depth} aria-disabled className="pointer-events-none text-muted-foreground">
        {line.text}
      </TreeRow>
    ) : (
      <TreeRow
        key={line.node.key}
        data-row-key={line.node.key}
        data-box-head={line.depth === 0 && line.node.team ? "" : undefined}
        tabIndex={currentFocus === line.node.key ? 0 : -1}
        depth={line.depth}
        expanded={line.node.children ? open.has(line.node.key) : undefined}
        selected={Boolean(line.node.selected)}
        aria-current={line.node.selected ? "page" : undefined}
        strong={line.node.strong}
        title={line.node.title ?? line.node.label}
        className={cn(line.node.muted && !line.node.selected && "text-muted-foreground [&_[data-slot=tree-icon]]:opacity-60")}
        icon={line.node.icon}
        trailing={line.node.meta}
        onToggle={line.node.children ? () => onToggle(line.node.key, !open.has(line.node.key)) : undefined}
        onClick={() => activate(line.node)}
      >
        {line.node.label}
      </TreeRow>
    );

  return (
    <Tree ref={treeRef} aria-label={label} className="gap-1 px-2" onFocus={onFocus} onKeyDown={onKeyDown}>
      {linesByTeam(lines).map((group) =>
        group.team ? (
          <TeamRowsBox key={group.key} team={group.team} selected={group.lines.length === 1 && selectedKey === group.key}>
            {group.lines.map(drawLine)}
          </TeamRowsBox>
        ) : (
          // No box around these: their icons stand under those in the boxes.
          <div key={group.key} role="none" className="flex flex-col [--tree-start:7px]">
            {group.lines.map(drawLine)}
          </div>
        ),
      )}
    </Tree>
  );
}

/**
 * A label over rows ("Projects", "Not in a project"; 2026-12-08): 24 high, small and gray at the
 * rows' depth, a hairline to the row's end. Not a row: it takes no focus and opens nothing. Home's
 * tree gives its "Projects" label the real folder's drops and ··· (`actions`, laid over the
 * hairline's end on hover or keyboard focus); `dropTarget` tints it while something is over it.
 */
export function TreeHeading({
  depth,
  children,
  actions,
  dropTarget = false,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & { depth: number; children: ReactNode; actions?: ReactNode; dropTarget?: boolean }) {
  return (
    <div
      role="presentation"
      data-slot="tree-heading"
      className={cn(
        "group/tree-heading relative flex h-6 shrink-0 items-center gap-2 rounded-[9px] pr-2 text-xs text-muted-foreground select-none",
        dropTarget && "bg-tint text-foreground",
        className,
      )}
      // Under the chevron of the row it belongs to.
      style={{ paddingLeft: `calc(var(--tree-start, 4px) + ${2 + depth * 16}px)` }}
      {...props}
    >
      <span className="shrink-0">{children}</span>
      {/* In a team's box a step darker than the box, where the gray one would hardly show. */}
      <span aria-hidden className="h-px min-w-0 flex-1 bg-[color-mix(in_oklab,var(--team-selected,var(--border)),var(--foreground)_8%)]" />
      {actions ? (
        <span className="absolute inset-y-0 right-0 flex items-center pl-1 opacity-0 group-hover/tree-heading:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
          {actions}
        </span>
      ) : null}
    </div>
  );
}
