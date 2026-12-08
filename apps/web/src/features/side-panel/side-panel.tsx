import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { SidebarContent } from "@otterflo/ui/components/sidebar";
import { TreeRow } from "@otterflo/ui/components/tree";
import { Add01Icon, ArrowReloadHorizontalIcon, BookOpen01Icon, HugeiconsIcon, MoreHorizontalIcon, Settings01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn, workspaceRelativePath } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { isCodeTab } from "@/features/github/format";
import { isTableTab } from "@/features/sources/table-tab";
import { NewDesignHost } from "@/features/design/new-design/new-design-dialog";
import { RepoDropHost } from "@/features/github/repo-drop-dialog";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { isHome, workbenchView } from "@/features/files/home/home-tab";
import "./builtin-sections";
import { useNewDot } from "./new-dot";
import { useSidePanelSections, type SidePanelSection } from "./registry";
import { DropLine, SECTION_DRAG_TYPE, SectionFrame } from "./section-frame";
import { dropBefore, moveBefore, moveBy, resolveOrder, setCollapsed, type SectionId } from "./sections";
import { useSidePanelSettings } from "./ui-settings";
import { LayoutSubmenu } from "@/shell/layout-controls";
import { SidePanelHeader } from "@/shell/side-panel-header";

/**
 * The Home side panel (Paper "Home · For everyone", "Side panel · section states";
 * contracts/side-panel.md): the workspace's name, the pinned + New and Guide, then the sections in
 * the person's order (Favorites, Teamspaces, Shared with you, Private, Chats), each collapsible
 * and movable from its ··· menu or by dragging its name. Order and collapsed sections are the
 * person's UI settings, so they follow them to every device.
 */
export function HomeSidePanel() {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const sections = useSidePanelSections();
  const [settings, change] = useSidePanelSettings(workspace.id);
  // Which sections show is each section's own call (a hook), reported by its host as it renders.
  const [hidden, setHidden] = useState<ReadonlySet<SectionId>>(new Set());

  const known = useMemo(() => sections.map((section) => section.id), [sections]);
  const order = useMemo(() => resolveOrder(settings.order, known), [settings.order, known]);
  const byId = useMemo(() => new Map(sections.map((section) => [section.id, section])), [sections]);
  const visible = order.filter((id) => !hidden.has(id));

  // Files that were deleted or moved out of reach leave their tabs and selection, whichever
  // sections are open. A database table's tab (W39) and Home (W139) aren't nodes: they stay. The
  // map's old tab (W116) goes: the Guide replaced it.
  const tree = useTreeState();
  useEffect(() => {
    if (tree.loaded) store.prune((id) => tree.nodes.has(id) || isTableTab(id) || isCodeTab(id) || isHome(id));
  }, [tree, store]);
  const collapsed = new Set(settings.collapsed);

  /** The saved order, keeping ids this app doesn't know (a newer one's sections) at the end. */
  const saveOrder = (next: SectionId[]) => change({ order: [...next, ...settings.order.filter((id) => !known.includes(id))] });
  const toggle = (id: SectionId) => change({ collapsed: setCollapsed(settings.collapsed, id, !collapsed.has(id)) });

  // Dragging a section by its name: the primary line shows where it lands.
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

  return (
    <>
      <SidePanelHeader>
        <span className="truncate">{workspace.name}</span>
        <WorkspaceMenu
          onRefresh={() => void session?.sync.refresh().catch(() => {})}
          onCloseFolders={() => {
            for (const id of files.expanded) store.setExpanded(id, false);
          }}
        />
      </SidePanelHeader>
      <SidebarContent className="pb-3">
        <PinnedRows />
        <div
          ref={list}
          className="relative flex flex-col"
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
                section={section}
                workspaceId={workspace.id}
                collapsed={collapsed.has(id)}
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
      {/* New › Design (W111, ⌥⌘D) and a drop on a repo folder (W114c): one host for every tree. */}
      <NewDesignHost />
      <RepoDropHost />
    </>
  );
}

/** One section: asks it whether it shows, and what's newest in it for the dot. */
function SectionHost({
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
  const dot = useNewDot(workspaceId, section.id, collapsed, latest);
  const report = useRef(onVisible);
  report.current = onVisible;
  useEffect(() => report.current(shown), [shown]);
  if (!shown) return null;
  const Body = section.Body;
  return (
    <SectionFrame
      id={section.id}
      label={section.label}
      labelIcon={section.labelIcon}
      collapsed={collapsed}
      dot={dot}
      first={first}
      last={last}
      dropLine={dropLine}
      newItem={newItem}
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

/**
 * + New and Guide, pinned above the sections. + New opens Home with its ask box focused
 * (`?ask=1`, read by Home); Guide opens the Guide page (`/guide`, 3R5Y-0).
 */
function PinnedRows() {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const path = useRouterState({ select: (router) => workspaceRelativePath(router.location.pathname) });
  const search = useSearch({ strict: false }) as { chat?: string };
  // Selected while Home shows, unless a row was chosen since (a folder, to look inside).
  const onHome =
    path === "/" && workbenchView({ activeTab: files.tabs.active, chatId: search.chat }) === "home" && (files.selectedId === null || isHome(files.selectedId));
  const onGuide = path === "/guide" || path === "/map";
  const goHome = () => {
    filesStore(workspace.id).goHome();
    void navigate({ href: `${pathIn(workspace.slug, at.home())}?ask=1` });
  };
  const goGuide = () => void navigate(at.guide());
  return (
    <div role="list" aria-label="Pinned" className="flex flex-col gap-px px-2 pt-0.5">
      <PinnedRow label="New" icon={Add01Icon} selected={onHome} onOpen={goHome} strong />
      <PinnedRow label="Guide" icon={BookOpen01Icon} selected={onGuide} onOpen={goGuide} />
    </div>
  );
}

function PinnedRow({
  label,
  icon,
  selected,
  strong,
  onOpen,
}: {
  label: string;
  icon: typeof Add01Icon;
  selected: boolean;
  strong?: boolean;
  onOpen: () => void;
}) {
  return (
    <TreeRow
      role="listitem"
      aria-current={selected ? "page" : undefined}
      selected={selected}
      tabIndex={0}
      className={cn(strong && !selected && "text-primary [&_[data-slot=tree-icon]>svg]:text-primary")}
      icon={<HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden />}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
    >
      {label}
    </TreeRow>
  );
}

function WorkspaceMenu({ onRefresh, onCloseFolders }: { onRefresh: () => void; onCloseFolders: () => void }) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Workspace options" />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onRefresh}>
          <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
          Refresh files
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onCloseFolders}>Close all folders</DropdownMenuItem>
        {/* The layout menu (W79), while a file is open beside the chat. */}
        <LayoutSubmenu />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate(at.settings("workspace"))}>
          <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          Workspace settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
