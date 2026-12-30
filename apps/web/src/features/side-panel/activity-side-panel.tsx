import { useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { PanelNew, PanelRow } from "@otterflo/ui/components/panel-row";
import { SidebarContent } from "@otterflo/ui/components/sidebar";
import { HugeiconsIcon, UnfoldLessIcon, UnfoldMoreIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { useNewDot } from "./new-dot";
import { moveAmongRows } from "./panel-keys";
import type { SectionMenuItem, SidePanelSection } from "./registry";
import { DropLine, SECTION_DRAG_TYPE, SectionFrame } from "./section-frame";
import { dropBefore, foldSection, isCollapsed, moveBefore, moveBy, panelSectionId, resolveOrder, savedOrder, setAllCollapsed, type SectionId } from "./sections";
import { useSidePanelSettings } from "./ui-settings";

/**
 * Every activity's side panel (contracts/side-panel.md): the header with the activity's name, its own
 * buttons, its ··· view menu and search; rows pinned at the top (+ New, Tasks' My tasks); then the
 * activity's sections in the person's order, each collapsible and movable from its ··· menu or by
 * dragging its name, with the new dot while collapsed. Order and collapsed sections are the person's UI
 * settings, one set per activity (./sections.ts, `panelSectionId`), so they follow them to every device.
 * The arrow keys go through all of its rows (./panel-keys.ts). The row at the bottom is the shell's.
 */
export function ActivitySidePanel({
  activity,
  title,
  menu,
  pinned,
  sections,
  sectionGap,
  children,
}: {
  /** The activity's id (`files` for Home): its sections' ids in UI settings are scoped by it. */
  activity: string;
  /** The activity's name, then its own buttons. */
  title: ReactNode;
  /**
   * The ··· view menu's items. `sectionItems` is Expand all sections and Collapse all sections, for
   * the activity to place among its own; a panel without its own items passes it through.
   */
  menu?: (sectionItems: ReactNode) => ReactNode;
  /** Rows that stay at the top, above the sections, and don't move (`PinnedRows`). */
  pinned?: ReactNode;
  sections: readonly SidePanelSection[];
  /** How far the sections after the first stand from what is above them, in pixels: 18 when left out. */
  sectionGap?: number;
  /** Dialogs and hosts the panel keeps (Home's New teamspace). */
  children?: ReactNode;
}) {
  const { workspace } = useActiveWorkspace();
  const [settings, change] = useSidePanelSettings(workspace.id);
  // Which sections show is each section's own call (a hook), reported by its host as it renders.
  const [hidden, setHidden] = useState<ReadonlySet<SectionId>>(new Set());

  const known = useMemo(() => sections.map((section) => panelSectionId(activity, section.id)), [sections, activity]);
  const order = useMemo(() => resolveOrder(settings.order, known), [settings.order, known]);
  const byId = useMemo(() => new Map(sections.map((section) => [panelSectionId(activity, section.id), section])), [sections, activity]);
  const visible = order.filter((id) => !hidden.has(id));
  const foldedByDefault = useMemo(
    () => sections.filter((section) => section.defaultCollapsed).map((section) => panelSectionId(activity, section.id)),
    [sections, activity],
  );
  const folded = (id: SectionId) => isCollapsed(settings.collapsed, id, foldedByDefault.includes(id));

  /** The saved order: this activity's sections, then other activities' (and a newer app's) as they were. */
  const saveOrder = (next: SectionId[]) => change({ order: savedOrder(settings.order, known, next) });
  const toggle = (id: SectionId) => change({ collapsed: foldSection(settings.collapsed, id, !folded(id), foldedByDefault.includes(id)) });
  const setAll = (open: boolean) => change({ collapsed: setAllCollapsed(settings.collapsed, known, open, foldedByDefault) });

  // Dragging a section by its name: the blue line shows where it lands.
  const [dragging, setDragging] = useState<SectionId | null>(null);
  const [landing, setLanding] = useState<SectionId | null | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const landingOf = (event: DragEvent): SectionId | null => {
    const rects = [...(list.current?.querySelectorAll<HTMLElement>(":scope > [data-section-id]") ?? [])].map((element) => {
      const rect = element.getBoundingClientRect();
      return { id: element.dataset.sectionId!, top: rect.top, height: rect.height };
    });
    return dropBefore(rects, event.clientY);
  };
  const endDrag = () => {
    setDragging(null);
    setLanding(undefined);
  };
  /** Whether a drop at `before` would move the dragged section at all. */
  const moves = (before: SectionId | null) => {
    if (!dragging) return false;
    const at = visible.indexOf(dragging);
    return before !== dragging && (before === null ? at !== visible.length - 1 : visible[at + 1] !== before);
  };

  const sectionItems = <SectionsMenuItems onSections={setAll} />;

  return (
    <>
      {/* The activity's name; the workspace's name and menu are in the row at the bottom (shell/workspace-row.tsx). */}
      <SidePanelHeader menu={menu ? menu(sectionItems) : sectionItems}>{title}</SidePanelHeader>
      <SidebarContent className="pb-3" onKeyDown={moveAmongRows}>
        {pinned}
        <div
          ref={list}
          className="relative flex flex-col"
          style={sectionGap === undefined ? undefined : ({ "--section-gap": `${sectionGap}px` } as CSSProperties)}
          onDragOver={(event) => {
            if (!dragging || !event.dataTransfer.types.includes(SECTION_DRAG_TYPE)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            const before = landingOf(event);
            setLanding(moves(before) ? before : undefined);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setLanding(undefined);
          }}
          onDrop={(event) => {
            if (!dragging || !event.dataTransfer.types.includes(SECTION_DRAG_TYPE)) return;
            event.preventDefault();
            const before = landingOf(event);
            if (moves(before)) saveOrder(moveBefore(order, dragging, before));
            endDrag();
          }}
        >
          {order.map((id) => {
            const section = byId.get(id);
            if (!section) return null;
            const index = visible.indexOf(id);
            return (
              <SectionHost
                key={id}
                id={id}
                section={section}
                workspaceId={workspace.id}
                collapsed={folded(id)}
                first={index === 0}
                last={index === visible.length - 1}
                dropLine={landing === id}
                onVisible={(shown) =>
                  setHidden((previous) => {
                    if (previous.has(id) !== shown) return previous;
                    const next = new Set(previous);
                    if (shown) next.delete(id);
                    else next.add(id);
                    return next;
                  })
                }
                onToggle={() => toggle(id)}
                onMove={(delta) => saveOrder(moveBy(order, visible, id, delta))}
                onDragStart={(event) => {
                  event.dataTransfer.setData(SECTION_DRAG_TYPE, id);
                  event.dataTransfer.effectAllowed = "move";
                  setDragging(id);
                }}
                onDragEnd={endDrag}
              />
            );
          })}
          {landing === null ? <DropLine className="bottom-0" /> : null}
        </div>
      </SidebarContent>
      {children}
    </>
  );
}

/** Expand all sections and Collapse all sections, in every side panel's ··· view menu. */
export function SectionsMenuItems({ onSections }: { onSections: (open: boolean) => void }) {
  return (
    <>
      <DropdownMenuItem onClick={() => onSections(true)}>
        <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.5} />
        Expand all sections
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onSections(false)}>
        <HugeiconsIcon icon={UnfoldLessIcon} strokeWidth={1.5} />
        Collapse all sections
      </DropdownMenuItem>
    </>
  );
}

/** One section: asks it whether it shows, and what's newest in it for the dot. */
function SectionHost({
  id,
  section,
  workspaceId,
  collapsed,
  first,
  last,
  dropLine,
  onVisible,
  onToggle,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  /** Its id in UI settings (scoped by the activity). */
  id: SectionId;
  section: SidePanelSection;
  workspaceId: string;
  collapsed: boolean;
  first: boolean;
  last: boolean;
  dropLine: boolean;
  onVisible: (shown: boolean) => void;
  onToggle: () => void;
  onMove: (delta: -1 | 1) => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const shown = (section.useVisible ?? alwaysShown)();
  const latest = (section.useLatest ?? noLatest)();
  const newItem = (section.useNewItem ?? noNewItem)();
  const menuItems = (section.useMenuItems ?? noMenuItems)();
  const headerActions = (section.useHeaderActions ?? noMenuItems)();
  const action = (section.useAction ?? noAction)();
  const label = (section.useLabel ?? noLabel)(collapsed) ?? section.label;
  const dot = useNewDot(workspaceId, id, collapsed, latest);
  const report = useRef(onVisible);
  report.current = onVisible;
  useEffect(() => report.current(shown), [shown]);
  if (!shown) return null;
  const Body = section.Body;
  return (
    <SectionFrame
      id={id}
      label={label}
      labelIcon={section.labelIcon}
      collapsed={collapsed}
      dot={dot}
      first={first}
      last={last}
      dropLine={dropLine}
      action={action}
      newItem={newItem}
      menuItems={menuItems}
      headerActions={collapsed ? openingFirst(headerActions, onToggle) : headerActions}
      onToggle={onToggle}
      onMove={onMove}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <Body />
    </SectionFrame>
  );
}

const alwaysShown = () => true;
const noLatest = () => null;
const noNewItem = () => null;
const noMenuItems = () => [];
const noAction = () => null;
const noLabel = (): string | undefined => undefined;

/**
 * A folded section's header buttons: what New file and New folder make gets its name among the section's
 * rows, so the section opens first.
 */
export function openingFirst(actions: readonly SectionMenuItem[], open: () => void): readonly SectionMenuItem[] {
  return actions.map((action) =>
    action.group === "new"
      ? {
          ...action,
          onSelect: () => {
            open();
            action.onSelect();
          },
        }
      : action,
  );
}

/** The rows pinned above the sections (+ New, My tasks): they don't move or collapse. */
export function PinnedRows({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="group" aria-label="Pinned" className={cn("flex flex-col px-2", className)}>
      {children}
    </div>
  );
}

/** A pinned row: a view or a filter, its icon under the plus of `NewRow`. Everything `PanelRow` takes works here too. */
export function PinnedRow({
  selected,
  trailing,
  onOpen,
  className,
  ...props
}: Omit<ComponentProps<typeof PanelRow>, "count" | "onClick" | "selected"> & {
  selected: boolean;
  /** The meta at the right edge: a count. */
  trailing?: ReactNode;
  /** What it opens. Left out on a row that is a link or a menu's trigger (`render`). */
  onOpen?: () => void;
}) {
  return <PanelRow aria-current={selected ? "page" : undefined} {...props} selected={selected} count={trailing} onClick={onOpen} className={cn("pl-1.5", className)} />;
}

/**
 * "+ New …", the first pinned row of a side panel: Home's + New, New task and New project, New design,
 * New routine, New chat, Add a plugin. One component, so they can't drift apart. Other props go on the
 * button, so a menu's trigger can render as one.
 */
export function NewRow({
  label,
  selected = false,
  onOpen,
  className,
  ...props
}: Omit<ComponentProps<typeof PanelNew>, "children" | "onClick"> & {
  label: string;
  /** The page of a new one shows now: the row is gray like any selected row, and its word isn't blue. */
  selected?: boolean;
  /** What it opens. Left out on a menu's trigger, whose own click and keys open the menu. */
  onOpen?: () => void;
}) {
  return (
    <PanelNew
      {...props}
      data-new-row=""
      aria-current={selected ? "page" : undefined}
      // Only with something to open: a menu's trigger brings its own click.
      {...(onOpen ? { onClick: onOpen } : {})}
      className={cn(selected && "bg-selected-row text-foreground hover:bg-selected-row focus-visible:bg-selected-row-hover", className)}
    >
      {label}
    </PanelNew>
  );
}

/** A count in a row's meta slot: small, gray, in step with the selected row's color. */
export function MetaCount({ value, tone }: { value: number | string | null | undefined; tone?: "warning" }) {
  if (value === null || value === undefined) return null;
  return (
    <span
      className={cn(
        "shrink-0 text-xs tabular-nums",
        tone === "warning" && value !== 0 ? "text-warning" : "text-muted-foreground group-aria-selected/tree-row:text-foreground",
      )}
    >
      {value}
    </span>
  );
}
