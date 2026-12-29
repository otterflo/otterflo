import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState, type ReactNode } from "react";
import { ChangePicture } from "@otterflo/ui/components/change-picture";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { ArrowRight01Icon, ArrowUpRight01Icon, HugeiconsIcon, Link01Icon, Undo02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { changeOfRunFile } from "@/features/changes/change";
import { ChangeTags, type ChangeTag } from "@/features/changes/change-tags";
import { useUndoChange } from "@/features/changes/undo-change";
import { useChangePicture } from "@/features/changes/use-change-picture";
import { listText } from "@/features/chats/change-lines";
import { measureOf, measureTags, type ChangeRow, type Measure } from "@/features/chats/change-rows";
import { setUndone, useUndone } from "@/features/chats/change-undone";
import { openHere } from "@/features/chats/item-cards/item-card";
import { NodeMark } from "@/features/chats/message-files";
import type { RunFileChange } from "@/features/chats/run-types";
import { isUndone, menuOf, nodeIdsOf } from "@/features/chats/turn-things";
import { useChangeCount, useSeen } from "@/features/chats/use-change-count";
import { fileTextQuery } from "@/features/files/content";
import { fileRoleAt } from "@/features/files/display-name";
import { fileKind } from "@/features/files/file-kinds";
import { filesStore } from "@/features/files/files-store";
import { pageLines } from "@/features/files/home/previews";
import { NodeIcon } from "@/features/files/node-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { leadHelpersQuery } from "@/features/swarms/api";
import { runSwarmFields } from "@/features/swarms/parse";
import type { Helper } from "@/features/swarms/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { urlIn } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { openingHref, ownOpening, type OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { baseName, plural } from "./format";
import { runFilesQuery } from "./queries";
import { useTaskFiles } from "./task-files";
import type { Run } from "./types";
import { helpersWithFiles, pageStart, runThings } from "./what-changed";

/*
 * What an agent's work on a task changed: a row for each thing, in one box. A click on something new opens
 * it, and on something that was there before its History, at this change. Its ··· takes the change back. When
 * there is only one, the box also shows it: how a new page starts, else what is different.
 */

const NO_FILES: readonly RunFileChange[] = [];
const NO_HELPERS: readonly Helper[] = [];

/** A long list shows its first rows. */
const SHOWN = 8;
/** Names said of what isn't there to open. */
const NAMED = 3;

/** One thing under another in a box of theirs. */
const LINE = "border-t border-line-subtle first:border-t-0";
/** A thing's card, without the frame that the box around it has already. */
const BARE = "[&>[data-slot=thing-card]]:rounded-none [&>[data-slot=thing-card]]:border-0 [&>[data-slot=thing-card]]:px-3.5";

/** The subagents of a lead's run whose work has files in it. Nothing is asked for a run that started none. */
export function useHelpersWithFiles(run: Run | null): readonly Helper[] {
  const leads = run !== null && runSwarmFields(run).swarm !== null;
  const { data } = useQuery({ ...leadHelpersQuery(run?.id ?? ""), enabled: leads });
  return useMemo(() => (leads && data ? helpersWithFiles(data.helpers) : NO_HELPERS), [leads, data]);
}

/** The box around what changed, and around what stands under it. */
export function ChangedBox({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section aria-label="What changed" data-slot="what-changed" className={cn("min-w-0 overflow-clip rounded-xl border border-line-raised bg-card", className)}>
      {children}
    </section>
  );
}

/** The things a run changed, a row each, and with `helpers` a row for each subagent with files of its own. */
export function ChangedFiles({
  runId,
  paths,
  helpers = NO_HELPERS,
  own = null,
  shows = false,
}: {
  runId: string;
  /** The run's `changedFiles`. */
  paths: readonly string[];
  helpers?: readonly Helper[];
  /** The file of the task whose page this is on. */
  own?: string | null;
  /** When it is only one thing, how that looks. */
  shows?: boolean;
}) {
  const tree = useTreeState();
  const undone = useUndone(runId);
  const run = useQuery({ ...runFilesQuery(runId), enabled: paths.length > 0 });
  const files = run.data?.fileChanges?.files ?? NO_FILES;
  const { rows, rest } = useMemo(() => runThings(paths, files, tree, undone), [paths, files, tree, undone]);
  const [all, setAll] = useState(false);
  const shown = all || rows.length <= SHOWN + 1 ? rows : rows.slice(0, SHOWN);
  return (
    <ul className="min-w-0">
      {shown.map((row) => (
        <Changed key={row.key} runId={runId} row={row} tree={tree} undone={isUndone(row, [], undone)} own={own} shows={shows && rows.length === 1} />
      ))}
      {shown.length < rows.length ? (
        <li className={LINE}>
          <button type="button" onClick={() => setAll(true)} className="flex h-9 w-full items-center px-3.5 pl-10 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
            {rows.length - shown.length} more
          </button>
        </li>
      ) : null}
      {rest.length ? (
        <li dir="auto" className={cn(LINE, "px-3.5 py-[13px] pl-10 text-sm wrap-anywhere text-muted-foreground")}>
          {rows.length ? "Also changed" : "Changed"} {listText(rest.length > NAMED + 1 ? [...rest.slice(0, NAMED), `${rest.length - NAMED} more`] : rest)}
        </li>
      ) : null}
      {helpers.map((helper) => (
        <HelperFiles key={helper.helper} helper={helper} />
      ))}
    </ul>
  );
}

/** What a subagent changed: its task's name, and its files in place once it is opened. */
function HelperFiles({ helper: { helper, task, run, review } }: { helper: Helper }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const own = useQuery({ ...runFilesQuery(run!.id), enabled: open });
  return (
    <li className={LINE}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-[46px] w-full min-w-0 items-center gap-2.5 px-3.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <ColorIcon name="tasks" size={16} />
        <span className="flex min-w-0 flex-1 gap-1.5">
          <span className="shrink-0 text-muted-foreground tabular-nums">{helper}</span>
          <bdi className="min-w-0 truncate font-medium text-foreground">{task.title}</bdi>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(review?.files ?? 0, "file", "files")}</span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      {open ? (
        <div id={id} className="min-w-0 border-t border-line-subtle pl-[26px]">
          {own.data ? (
            <ChangedFiles runId={own.data.id} paths={own.data.changedFiles} />
          ) : own.isError ? (
            <p role="status" className="flex min-h-[46px] items-center px-3.5 text-sm text-muted-foreground">
              Can't show its files
            </p>
          ) : (
            <Skeleton aria-label="Loading its files" className="mx-3.5 my-4 h-3.5 w-40" />
          )}
        </div>
      ) : null}
    </li>
  );
}

// A thing ----------------------------------------------------------------------------------------

function Changed({ runId, row, tree, undone, own, shows }: { runId: string; row: ChangeRow; tree: TreeState; undone: boolean; own: string | null; shows: boolean }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const { taskOf } = useTaskFiles();
  const [ref, seen] = useSeen();
  const measure = useMemo(() => measureOf(row, tree), [row, tree]);
  const isOwn = own !== null && row.node?.id === own;
  const count = useChangeCount(row.kind === "task" && !isOwn ? UNMEASURED : measure, seen);
  const { node } = row;
  // What an agent wrote in the task it works on is its description.
  const title = isOwn ? "This task's description" : row.name;
  const item: OpenItem | null = !node ? null : row.kind === "task" && row.taskKey ? { kind: "task", id: row.taskKey, title: row.name, file: { id: node.id, name: node.name } } : { kind: "node", node };
  const status = row.kind === "task" && !isOwn && node ? (taskOf(node)?.status ?? null) : null;
  const tags: ChangeTag[] = undone ? [{ tone: "gray", text: "Undone" }] : measure.by !== "new" && row.kind === "task" && !isOwn ? (status ? [{ tone: "gray", text: taskStatusLabels[status] }] : []) : measureTags(measure, count);

  // What was there before opens at this change, in its History. A design and a task have pages of their own for that.
  const at = !undone && measure.by !== "new" && (row.kind === "file" || isOwn) ? (row.files[0]?.version ?? null) : null;
  const there = item && opener.opening(item);
  const href = there ? openingHref(workspace.slug, at !== null && there.how === "go" && there.activity === "files" ? { ...there, search: { ...there.search, version: String(at) } } : there) : undefined;
  const open = () => {
    if (!item || !node) return;
    if (at !== null) filesStore(workspace.id).openHistory(node.id, at);
    if (!isOwn) opener.open(item);
  };

  return (
    <li ref={ref} className={LINE}>
      <ThingCard
        icon={isOwn ? <ColorIcon name="tasks" size={16} /> : node ? <NodeMark node={node} tree={tree} /> : <NodeIcon name={baseName(row.path)} role={row.kind === "file" ? fileRoleAt(baseName(row.path), row.path) : row.kind} className="size-4" />}
        title={title}
        tags={tags.length ? <ChangeTags tags={tags} /> : undefined}
        render={href ? <a href={href} onClick={(event) => openHere(event, open)} /> : undefined}
        className={cn(BARE, !(item && node) && "rounded-none border-0 px-3.5")}
        menu={
          item && node ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`More for ${title}`} />} />
              <DropdownMenuContent align="end" className="w-48">
                <ChangedMenu runId={runId} row={row} item={item} measure={measure} undone={undone} tree={tree} own={isOwn} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
      {shows && !undone ? <Look row={row} isNew={measure.by === "new"} onOpen={open} /> : null}
    </li>
  );
}

/** For what says where it stands, and not how much changed. */
const UNMEASURED: Measure = { by: "unknown" };

function ChangedMenu({ runId, row, item, measure, undone, tree, own }: { runId: string; row: ChangeRow; item: OpenItem; measure: Measure; undone: boolean; tree: TreeState; own: boolean }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const { undo } = useUndoChange();
  const canWrite = useCanWrite();
  const node = row.node!;
  const { undo: changes } = menuOf({ row, done: [], isNew: measure.by === "new", takenBack: undone, canWrite: canWrite(node.rootId, node.id) });
  // It asks where it has to, says what it did, and offers to put it back (features/changes).
  const takeBack = () => void undo(changes, { onSettled: (settled) => setUndone(runId, nodeIdsOf(row, []), settled) });
  const copyLink = () => {
    const opening = ownOpening(item, { tree });
    const url = opening.how === "go" ? urlIn(workspace.slug, opening.link ?? opening.to) : new URL(openingHref(workspace.slug, opening), window.location.origin).href;
    void navigator.clipboard.writeText(url).then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link"),
    );
  };
  return (
    <>
      {own ? null : (
        <MenuItem icon={ArrowUpRight01Icon} onClick={() => opener.open(item)}>
          Open
        </MenuItem>
      )}
      {changes.length ? (
        <MenuItem icon={Undo02Icon} onClick={takeBack}>
          Undo just this
        </MenuItem>
      ) : null}
      <MenuItem icon={Link01Icon} onClick={copyLink}>
        Copy link
      </MenuItem>
    </>
  );
}

function MenuItem({ icon, onClick, children }: { icon: IconSvgElement; onClick: () => void; children: ReactNode }) {
  return (
    <DropdownMenuItem onClick={onClick}>
      <HugeiconsIcon icon={icon} strokeWidth={1.5} />
      {children}
    </DropdownMenuItem>
  );
}

// How the one thing looks ------------------------------------------------------------------------

/** Under the row of the only thing that changed: how a new page starts, else what is different. A click goes where the row goes. */
function Look({ row, isNew, onOpen }: { row: ChangeRow; isNew: boolean; onOpen: () => void }) {
  const [file] = row.files;
  if (!file || row.kind === "task") return null;
  const isPage = row.kind === "file" && fileKind(row.node?.name ?? row.path, row.node?.mediaType) === "markdown";
  // Someone who selects words of it doesn't want to go there.
  const go = () => window.getSelection()?.isCollapsed !== false && onOpen();
  return <div onClick={go}>{isNew && isPage ? <NewPage file={file} /> : <Difference row={row} />}</div>;
}

function NewPage({ file }: { file: RunFileChange }) {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  const [ref, seen] = useSeen();
  const page = useQuery({ ...fileTextQuery(storage!, workspace.id, file.nodeId, file.version), enabled: storage !== null && seen, retry: false });
  const start = useMemo(() => (page.data ? pageStart(pageLines(page.data.text, 4)) : null), [page.data]);
  if (page.isError || (page.data && !start)) return null;
  return (
    <div ref={ref} dir="auto" className="flex min-w-0 flex-col gap-1.5 pt-1.5 pr-5 pb-5 pl-10">
      {start ? (
        <>
          {start.title ? <p className="line-clamp-2 text-lg leading-[26px] font-semibold tracking-[-0.01em] wrap-anywhere text-foreground">{start.title}</p> : null}
          {start.text.map((text, index) => (
            <p key={index} className="line-clamp-2 text-[15px] leading-6 wrap-anywhere text-foreground">
              {text}
            </p>
          ))}
        </>
      ) : (
        <div role="status" aria-label="Loading how it starts" className="flex flex-col gap-1.5">
          <Skeleton className="my-1 h-[18px] w-3/5" />
          <Skeleton className="my-1.5 h-3 w-full" />
          <Skeleton className="my-1.5 h-3 w-4/5" />
        </div>
      )}
    </div>
  );
}

function Difference({ row }: { row: ChangeRow }) {
  const changes = useMemo(() => row.files.map(changeOfRunFile), [row]);
  const { ref, picture, isLoading } = useChangePicture({ changes, ...(row.kind === "file" || row.kind === "task" ? {} : { kind: row.kind, name: row.name, path: row.path, ...(row.node ? { nodeId: row.node.id } : {}) }) });
  return (
    <div ref={ref} className={cn("min-w-0 empty:hidden", picture?.kind === "words" ? "pr-5 pb-4 pl-10" : "px-3.5 pb-3.5")}>
      {picture ? <ChangePicture {...picture} /> : isLoading ? <Skeleton className="h-11 rounded-lg" /> : null}
    </div>
  );
}
