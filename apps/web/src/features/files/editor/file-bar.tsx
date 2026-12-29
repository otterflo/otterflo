import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Crumbs, HeaderTime, PageHeader } from "@otterflo/ui/components/page-header";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { useMounts } from "@/features/github/api";
import { mountAt } from "@/features/github/format";
import { useItemIcons } from "@/features/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useOnline } from "@/lib/online";
import { authorInWords } from "@/lib/storage/authors";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { atTime, pageTime } from "@/lib/time";
import { ancestorsOf, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { PageTop } from "@/shell/page-top";
import { useOpenItem } from "@/shell/use-open-item";
import { displayName, fileRole } from "../display-name";
import { FolderMark } from "../folder-mark";
import { ThingIcon } from "../thing-icon";
import { openFilesPlace, useOpenFiles } from "./open-files";
import { FileTabsMenu } from "./tab-menu";

/*
 * The row on top of everything that opens in Files: where it is at the left (its team folder, its
 * folders, its own name), and at the right who's here, what isn't saved yet, the kind's own control,
 * when it last changed, and ···. It is the page's top row, so it moves the window and ends with the
 * chat's part (shell/page-top.tsx). With two or more files open, the name opens the list of them
 * (./open-files-list.tsx). A design, a brand kit, a repo, a table and a skill draw the same row.
 */

/** Below this width the row is narrow (beside a chat): a kind's own buttons are icons. The `@max-[640px]` container queries say the same. */
export const NARROW_BAR = 640;

/** The slots at the right, in their one order. */
export const FILE_BAR_SLOTS = ["presence", "saved", "viewSwitch", "action", "ask", "time", "more"] as const;
export type FileBarSlot = (typeof FILE_BAR_SLOTS)[number];
export type FileBarSlots = Partial<Record<FileBarSlot, ReactNode>>;

/** Whether the row around is narrow: the controls' tooltips name what a narrow row draws as an icon. */
const NarrowBarContext = createContext(false);
export const useNarrowBar = () => use(NarrowBarContext);

/** The nearest container (CSS container queries) around `element`: the row, or the page header it sits in. */
function nearestContainer(element: Element | null): Element | null {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) {
    const type = getComputedStyle(at).containerType;
    if (type && type !== "normal") return at;
  }
  return null;
}

/** Whether the container the controls sit in is narrower than `NARROW_BAR`, as its container queries see it. */
function useMeasuredNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const container = nearestContainer(ref.current);
    if (!container) return;
    const check = () => setNarrow(container.clientWidth < NARROW_BAR);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(container);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * The right side of the row, in its one order. A slot with nothing to show takes no room. A page with
 * a header of its own (a task's page, a project's Overview) puts these in it.
 */
export function FileBarControls({ className, ...slots }: FileBarSlots & { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const narrow = useMeasuredNarrow(ref);
  return (
    <NarrowBarContext value={narrow}>
      <div ref={ref} data-slot="file-bar-controls" className={cn("flex shrink-0 items-center gap-2", className)}>
        {FILE_BAR_SLOTS.map((name) =>
          slots[name] ? (
            <span key={name} data-file-bar-slot={name} className="contents">
              {slots[name]}
            </span>
          ) : null,
        )}
      </div>
    </NarrowBarContext>
  );
}

/** Whether something has been so for `ms`: what is over in a moment isn't worth a word. */
function useLasting(now: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!now) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [now, ms]);
  return now && lasting;
}

/** A save that takes longer than this says so. */
const SLOW_SAVE_MS = 1_000;

/**
 * What isn't saved: "Saving…" once a save takes a moment, "Not saved" with Retry after one failed, and
 * "Offline" while nothing can be sent. A file that is saved says nothing: the time beside it does.
 */
export function SaveStatus({ status, onRetry }: { status: "saved" | "saving" | "unsaved"; onRetry?: () => void }) {
  const online = useOnline();
  const slow = useLasting(status === "saving", SLOW_SAVE_MS);
  if (!online && status !== "saved")
    return (
      <Tooltip>
        <TooltipTrigger render={<span role="status" className="shrink-0 text-sm whitespace-nowrap text-muted-foreground" />}>Offline</TooltipTrigger>
        <TooltipContent side="bottom">Your changes are kept here and saved when you're back online</TooltipContent>
      </Tooltip>
    );
  if (status === "unsaved")
    return (
      <span role="status" className="flex shrink-0 items-center gap-1 text-sm whitespace-nowrap text-destructive">
        Not saved
        {onRetry ? (
          <>
            <span aria-hidden>·</span>
            <Button size="sm" variant="ghost" onClick={onRetry} className="-mx-1 px-1 text-sm text-destructive hover:text-destructive">
              Retry
            </Button>
          </>
        ) : null}
      </span>
    );
  return slow ? (
    <span role="status" className="shrink-0 text-sm whitespace-nowrap text-muted-foreground">
      Saving…
    </span>
  ) : null;
}

/** When a file last changed, with who did it in its tooltip. It opens what changed in the file, and closes it. */
export function FileTime({ node, open, onOpen }: { node: Pick<TreeNode, "updatedAt" | "updatedBy">; open: boolean; onOpen: () => void }) {
  const { me } = useActiveWorkspace();
  // Tomorrow the same change was "Sun 4:40 PM".
  const now = new Date(useNow(60_000));
  const label = `Changed by ${authorInWords(node.updatedBy, me.user.id)} ${atTime(node.updatedAt, now)}`;
  return (
    <HeaderTime
      time={pageTime(node.updatedAt, now)}
      label={label}
      aria-label={`History. ${label}`}
      aria-pressed={open}
      onClick={onOpen}
    />
  );
}

export type Places = ComponentProps<typeof Crumbs>["items"];

/**
 * A folder and the ones around it, from its team folder in, each leading to itself in the tree. They
 * are named as the tree names them, and only the ones with an icon of their own have one here.
 */
export function useFolderPlaces(folder: TreeNode | null | undefined, onFolder?: (folder: TreeNode) => void): Places {
  const state = useTreeState();
  const icons = useItemIcons();
  const mounts = useMounts(useActiveWorkspace().workspace.id).data;
  const opener = useOpenItem();
  if (!folder) return [];
  return [...ancestorsOf(state, folder.id), folder].map((each, index) => {
    const isMarked = index === 0 || icons.has(each.id) || fileRole(each, state) === "projectFolder" || mountAt(mounts, pathOf(state, each.id)) !== null;
    return {
      icon: isMarked ? <FolderMark folder={each} state={state} /> : undefined,
      label: displayName(each, state),
      onClick: () => (onFolder ? onFolder(each) : opener.openNode(each.id, { name: each.name })),
    };
  });
}

/** Where something in the tree is: its folders, itself. */
function useFilePlaces(node: TreeNode, onAncestor?: (folder: TreeNode) => void): Places {
  const state = useTreeState();
  const folders = useFolderPlaces(ancestorsOf(state, node.id).at(-1), onAncestor);
  return [...folders, { icon: <ThingIcon node={node} state={state} />, label: displayName(node, state) }];
}

/**
 * The row itself, for anything that opens in Files. `id` is the thing's id among the open files; its
 * name then opens their list, and a right click on where it is has its menu. `inner` is for a row inside
 * another page, which isn't the window's top.
 */
export function FileTop({
  id,
  places,
  leading,
  actions,
  inner = false,
  className,
}: {
  id: string | null;
  /** From the outside in; the last one is the thing itself. */
  places: Places;
  /** Before where it is: Designs' way back. */
  leading?: ReactNode;
  actions?: ReactNode;
  inner?: boolean;
  className?: string;
}) {
  const files = useOpenFiles();
  const listed = files !== null && !inner && files.tabs.tabs.length > 1;
  const items = listed ? places.map((place, index) => (index === places.length - 1 ? { ...place, popup: openFilesPlace(files) } : place)) : places;
  const where = (
    <>
      {leading}
      {files && id && !inner ? (
        <FileTabsMenu tabs={files.tabs} onClose={files.close}>
          <span data-tab-id={id} className="contents">
            <Crumbs items={items} />
          </span>
        </FileTabsMenu>
      ) : (
        <Crumbs items={items} />
      )}
    </>
  );
  const box = cn("@container/file-bar", className);
  return inner ? (
    <PageHeader actions={actions} className={box}>
      {where}
    </PageHeader>
  ) : (
    <PageTop actions={actions} className={box}>
      {where}
    </PageTop>
  );
}

/** `FileTop` of something in the tree: a file, a design, a brand kit, a repo's folder. With `onAncestor`, its folders lead there. */
export function Breadcrumb({
  node,
  leading,
  trailing,
  onAncestor,
  inner,
  className,
}: {
  node: TreeNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onAncestor?: (folder: TreeNode) => void;
  inner?: boolean;
  className?: string;
}) {
  return <FileTop id={node.id} places={useFilePlaces(node, onAncestor)} leading={leading} actions={trailing} inner={inner} className={className} />;
}
