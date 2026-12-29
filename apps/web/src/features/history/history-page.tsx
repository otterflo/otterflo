import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Cancel01Icon } from "@otterflo/ui/lib/icons";
import { moveRowFocus } from "@otterflo/ui/lib/row-focus";
import { cn } from "@otterflo/ui/lib/utils";
import { useUndoChange } from "@/features/changes/undo-change";
import { usePageAbout } from "@/features/chats/beside/about";
import { TryAgain } from "@/features/files/home/home-section";
import { placesOf } from "@/features/files/home/place";
import { useHomeSeen } from "@/features/files/home/use-home-seen";
import { isMyFilesRoot, MY_FILES } from "@/features/files/my-files";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, emptyTree } from "@/lib/tree/tree-state";
import { useLayoutState } from "@/shell/layout-store";
import { windowChrome, WindowDragRow } from "@/shell/window-chrome";
import { allLink, PRIVATE, useHistoryFilter, type HistoryFilter } from "./address";
import { historyKey } from "./api";
import { ChangeList } from "./change-list";
import { useKeepPlace } from "./keep-place";
import { useLeft } from "./left";
import { LinesMenu } from "./line-menu";
import { useNearWatch } from "./near";
import { NothingChanged } from "./nothing";
import { OlderChanges } from "./older";
import { usePointing, type Pointing } from "./pointing";
import { DaySkeleton } from "./skeletons";
import { useAimed } from "./still";
import { LineToolsContext, type LineTools } from "./tools";
import { useHistory } from "./use-history";
import { useLinks } from "./use-links";
import { filterWords, isFiltered } from "./words";

/*
 * History (contracts/product-api.md, "History"): what people and agents changed, everywhere the reader
 * can look, newest first. Files, designs, repositories and routines in one list, by day, each with a
 * small picture of what is different now.
 */

/** The list shows once the first of it was read, or after this. */
const READS_MS = 600;

export function HistoryPage() {
  const { workspace } = useActiveWorkspace();
  const { filter, teams } = useHistoryFilter();
  const ownRoot = useOwnRoot();
  // Reading History counts as having looked, as Home does. Another filter is no other visit.
  const onSeen = useHomeSeen(workspace.id);
  usePageAbout(null, filter.team === PRIVATE ? ownRoot : teams.team?.rootId);
  const id = [workspace.id, filter.who, filter.team ?? "all"].join(" ");
  const folder = filter.team === PRIVATE ? MY_FILES : (teams.team?.name ?? null);
  return (
    <section aria-label="History" className="@container/page relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* In a browser the changes begin at the top, beside the page's buttons. In the Otterflo app this moves the window. */}
      <WindowDragRow
        className={
          windowChrome() === "browser"
            ? "z-10 @min-[1060px]/page:pointer-events-none @min-[1060px]/page:absolute @min-[1060px]/page:inset-x-0 @min-[1060px]/page:top-0 @min-[1060px]/page:bg-transparent @min-[1060px]/page:[&_:is(a,button)]:pointer-events-auto"
            : undefined
        }
      />
      <Changes key={id} id={id} filter={filter} folder={folder} onSeen={onSeen} />
    </section>
  );
}

/** The person's own Private folder. */
function useOwnRoot(): string | null {
  const tree = useTreeState();
  return childrenOf(tree, null).find(isMyFilesRoot)?.id ?? null;
}

/** The changes of one filter. Another one starts anew, at the top. */
export function Changes({
  id,
  filter,
  folder,
  onSeen,
}: {
  id: string;
  filter: HistoryFilter;
  /** The name of the folder that was chosen. */
  folder: string | null;
  /** The person followed a link in it. */
  onSeen: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { days, visit, failed, retry, older } = useHistory(filter);
  const { isShown, wasRead } = useShownOnceRead(scroller, days !== null);
  const pointing = usePointing(scroller, (key) => (days ?? []).some(({ entries }) => entries.some((entry) => entry.key === key)));
  const tools = useTools(onSeen, wasRead, pointing);
  const left = useLeft(id, scroller);
  const watch = useNearWatch(scroller);
  const content = useKeepPlace(scroller);
  const lines = (days ?? []).reduce((count, { entries }) => count + entries.length, 0);
  const isEmpty = days !== null && lines === 0;
  const keys = useMemo(() => (days ?? []).flatMap(({ entries }) => entries.map((entry) => entry.key)), [days]);
  const aimed = useAimed(keys);
  return (
    <LineToolsContext value={tools}>
      <div
        ref={scroller}
        data-scroll-restoration-id={`history ${id}`}
        className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto pt-2", windowChrome() === "browser" && "@min-[1060px]/page:pt-[30px]")}
      >
        <div ref={content} className={cn("relative mx-auto flex w-full max-w-[872px] flex-col px-4 pb-16", isEmpty ? "flex-1" : "shrink-0")}>
          <h1 className="sr-only">History</h1>
          <FilterLine filter={filter} folder={folder} />
          {failed ? (
            <TryAgain onRetry={retry}>Couldn't load History.</TryAgain>
          ) : (
            <div className={cn("relative flex flex-col", isEmpty && "flex-1")}>
              {isEmpty ? <NothingChanged filter={filter} folder={folder} older={older} /> : null}
              {isShown || isEmpty ? null : (
                <div className={cn(days && "absolute inset-x-0 top-0")}>
                  <DaySkeleton />
                </div>
              )}
              <div onKeyDown={moveRowFocus} onClickCapture={aimed} className={cn("flex flex-col", !isShown && "invisible")}>
                {days ? (
                  <LinesMenu lines={tools.lines}>
                    {(openMenu) => <ChangeList days={days} visit={visit} left={left} watch={watch} pointed={pointing.pointed} openMenu={openMenu} />}
                  </LinesMenu>
                ) : null}
                <OlderChanges older={older} lines={lines} scroller={scroller} isEmpty={lines === 0} />
              </div>
            </div>
          )}
        </div>
      </div>
    </LineToolsContext>
  );
}

/** Whose changes these are, and where, while the side panel that says so is closed. */
function FilterLine({ filter, folder }: { filter: HistoryFilter; folder: string | null }) {
  const { sidePanel } = useLayoutState();
  if (sidePanel?.open || !isFiltered(filter)) return null;
  return (
    <div className="flex px-1 pb-4">
      <Link {...allLink} aria-label={`${filterWords(filter, folder)}. Show everything`} className="flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-chip pr-2 pl-2.5 text-xs text-chip-foreground outline-none hover:bg-secondary-hover focus-visible:bg-secondary-hover">
        <span dir="auto" className="min-w-0 truncate">
          {filterWords(filter, folder)}
        </span>
        <IconSlot icon={Cancel01Icon} size={14} />
      </Link>
    </div>
  );
}

function useTools(onSeen: () => void, wasRead: () => void, { point, asked, clear }: Pointing): LineTools {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const ownRoot = useOwnRoot();
  const { byRoot } = useTeamsByRoot();
  // Of the files it needs only which folder is the reader's own.
  const places = useMemo(() => placesOf(state, byRoot), [ownRoot, byRoot]);
  const rootOfTeam = useMemo(() => {
    const roots = new Map([...byRoot.values()].map((team) => [team.id, team.rootId]));
    return (teamId: string) => roots.get(teamId) ?? null;
  }, [byRoot]);
  const linkTo = useLinks(onSeen);
  const canWrite = useCanWrite();
  const { undo: undoChange } = useUndoChange();
  const changed = useCallback(() => void queryClient.invalidateQueries({ queryKey: historyKey(workspace.id) }), [queryClient, workspace.id]);
  const undo = useCallback<LineTools["undo"]>((changes) => undoChange(changes).then(changed), [undoChange, changed]);
  const [lines] = useState<LineTools["lines"]>(() => new Map());
  return useMemo(
    () => ({ places, linkTo, wasRead, tree: () => session?.tree.getState() ?? emptyTree, rootOfTeam, canWrite, undo, changed, point, asked, clear, lines }),
    [places, linkTo, wasRead, session, rootOfTeam, canWrite, undo, changed, point, asked, clear, lines],
  );
}

/**
 * What a line is called and shows is read from its file. The list waits for the lines on the screen, so
 * that none of them changes under someone's eyes. What was read before shows at once.
 */
function useShownOnceRead(scroller: RefObject<HTMLElement | null>, isThere: boolean): { isShown: boolean; wasRead: () => void } {
  const [isShown, setShown] = useState(false);
  const wasRead = useCallback(() => {
    const list = scroller.current;
    if (!list) return;
    const end = list.getBoundingClientRect().bottom;
    if ([...list.querySelectorAll("[data-reading]")].every((line) => line.getBoundingClientRect().top >= end)) setShown(true);
  }, [scroller]);
  useLayoutEffect(() => {
    if (isThere && !isShown) wasRead();
  }, [isThere, isShown, wasRead]);
  useEffect(() => {
    if (!isThere || isShown) return;
    const timer = setTimeout(() => setShown(true), READS_MS);
    return () => clearTimeout(timer);
  }, [isThere, isShown]);
  return { isShown, wasRead };
}
