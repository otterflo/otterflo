import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { ArrowUpRight01Icon, HistoryIcon, HugeiconsIcon, Link01Icon, Undo02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { ChangeTags, type ChangeTag } from "@/features/changes/change-tags";
import { useUndoChange } from "@/features/changes/undo-change";
import { fileRoleAt } from "@/features/files/display-name";
import { fileKind } from "@/features/files/file-kinds";
import { filesStore } from "@/features/files/files-store";
import { placeMark } from "@/features/files/home/place-mark";
import { placesOf } from "@/features/files/home/place";
import { NodeIcon } from "@/features/files/node-icon";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { accountQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { openItemOf, type DoneAction, type DoneItem } from "@/features/runs/done-actions";
import { taskQuery } from "@/features/tasks/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { urlIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeNode, TreeState } from "@/lib/tree/tree-state";
import { openingHref, ownOpening, type OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { usePageThing } from "./beside/about";
import { measureOf, measureTags, type ChangeRow, type Measure } from "./change-rows";
import { setUndone, useUndone } from "./change-undone";
import { changesText } from "./change-lines";
import { folderLabel } from "./format";
import { openHere } from "./item-cards/item-card";
import { useChatItems } from "./item-cards/item-context";
import { DesignImage, NodeImage } from "./item-cards/records/pictures";
import { NodeMark } from "./message-files";
import { isUndone, menuOf, nodeIdsOf } from "./turn-things";
import { useChangeCount, useSeen } from "./use-change-count";

/*
 * One thing an agent made or changed: its icon, its name, and how much changed. It opens the thing, and
 * its menu shows what changed, takes it back, or copies a link to it. It works anywhere in the app; in a
 * chat the thing opens beside that chat.
 */

const NEW: ChangeTag[] = [{ tone: "blue", text: "New" }];
const NOTHING: readonly DoneAction[] = [];

export interface ChangeCardProps {
  runId: string;
  /** From `changeRows(files, tree)` (./change-rows.ts). */
  row: ChangeRow;
  /** What Otterflo's own tools did to it in the run: a task it moved, an image it made. */
  done?: readonly DoneAction[];
  /** Instead of opening the thing where the person is. */
  onOpen?: () => void;
  /** False: a design or an image without its picture, where there is no room for one, or it is shown already. */
  withPicture?: boolean;
}

export function ChangeCard({ withPicture = true, ...props }: ChangeCardProps) {
  const { node, kind } = props.row;
  const hasPicture = node !== null && (kind === "design" || (kind === "file" && fileKind(node.name, node.mediaType) === "image"));
  return withPicture && hasPicture ? <PicturedCard {...props} node={node} /> : <Card {...props} />;
}

/** A design and an image show what they look like, and where they are. Not the one that is on the page beside the chat. */
function PicturedCard({ node, ...props }: Omit<ChangeCardProps, "withPicture"> & { node: TreeNode }) {
  const tree = useShownTree();
  const beside = usePageThing();
  const { byRoot } = useTeamsByRoot();
  if (beside?.kind === "node" && beside.id === node.id) return <Card {...props} />;
  return <Card {...props} place={placeMark(placesOf(tree, byRoot).ofRoot(node.rootId))} />;
}

/** The tree a gallery gives (./item-cards), else the live one. */
function useShownTree(): TreeState {
  const live = useTreeState();
  return useChatItems()?.tree ?? live;
}

function Card({ runId, row, done = NOTHING, onOpen, place }: Omit<ChangeCardProps, "withPicture"> & { /** The folder it is in: such a card has a picture. */ place?: { icon?: ReactNode; name: string } }) {
  const items = useChatItems();
  const tree = useShownTree();
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const [ref, seen] = useSeen();
  const measure = useMemo(() => measureOf(row, tree), [row, tree]);
  const count = useChangeCount(measure, seen);
  const takenBack = isUndone(row, done, useUndone(runId));
  const task = useQuery({ ...taskQuery(workspace.id, row.taskKey ?? ""), enabled: row.kind === "task" && row.node !== null && seen, staleTime: 30_000, retry: false, refetchInterval: false });

  const { node } = row;
  const title = task.data?.title ?? row.name;
  const item = itemOf(row, title);
  const open = onOpen ?? (() => item && opener.open(item, { chat: items?.chatId }));
  const tags = takenBack ? [{ tone: "gray" as const, text: "Undone" }] : tagsOf(row, done, measure, count, task.data?.status ?? null);
  return (
    <div ref={ref} data-change-card={row.kind} className="min-w-0">
      <ThingCard
        icon={place ? place.icon : <RowMark row={row} tree={tree} />}
        picture={place && node ? seen ? <Picture row={row} node={node} tree={tree} workspaceId={workspace.id} /> : <RowMark row={row} tree={tree} /> : undefined}
        title={title}
        note={place?.name}
        tags={tags.length ? <ChangeTags className="gap-2.5" tags={tags} /> : undefined}
        render={item ? <a href={opener.href(item, { chat: items?.chatId })} title={folderLabel(row.path) || undefined} onClick={(event) => openHere(event, open)} /> : undefined}
        menu={
          item && node ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`More for ${title}`} />} />
              <DropdownMenuContent align="end" className="w-44">
                <CardMenu runId={runId} row={row} node={node} item={item} done={done} measure={measure} takenBack={takenBack} tree={tree} onOpen={open} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
    </div>
  );
}

/** What it opens: a task as the task, everything else by its file or folder. Null for what isn't there. */
function itemOf({ kind, node, taskKey }: ChangeRow, title: string): OpenItem | null {
  if (!node) return null;
  return kind === "task" && taskKey ? { kind: "task", id: taskKey, title, file: { id: node.id, name: node.name } } : { kind: "node", node };
}

function tagsOf(row: ChangeRow, done: readonly DoneAction[], measure: Measure, count: number | null | undefined, status: keyof typeof taskStatusLabels | null): ChangeTag[] {
  if (measure.by === "new" || done.some(({ undo }) => undo?.kind === "delete")) return NEW;
  // How often a task's file changed says less than where the task stands.
  if (row.kind === "task") return status ? [{ tone: "gray", text: taskStatusLabels[status] }] : [];
  return measureTags(measure.by === "unknown" && done.length ? { by: "changed" } : measure, count);
}

/** Its own icon, else its kind's. */
function RowMark({ row, tree }: { row: ChangeRow; tree: TreeState }) {
  if (row.node) return <NodeMark node={row.node} tree={tree} />;
  const name = row.path.slice(row.path.lastIndexOf("/") + 1);
  return <NodeIcon name={name} role={row.kind === "file" ? fileRoleAt(name, row.path) : row.kind} className="size-4" />;
}

function Picture({ row, node, tree, workspaceId }: { row: ChangeRow; node: TreeNode; tree: TreeState; workspaceId: string }): ReactNode {
  const mark = <RowMark row={row} tree={tree} />;
  if (row.kind !== "design") return <NodeImage node={node} workspaceId={workspaceId} fallback={mark} />;
  return (
    // As high as the frame, so a long screen shows its top.
    <span className="flex size-full items-stretch justify-center">
      <DesignImage designId={node.id} workspaceId={workspaceId} tree={tree} fallback={<span className="self-center">{mark}</span>} fills />
    </span>
  );
}

function CardMenu({
  runId,
  row,
  node,
  item,
  done,
  measure,
  takenBack,
  tree,
  onOpen,
}: {
  runId: string;
  row: ChangeRow;
  node: TreeNode;
  item: OpenItem;
  done: readonly DoneAction[];
  measure: Measure;
  takenBack: boolean;
  tree: TreeState;
  onOpen: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const { undo } = useUndoChange();
  const canWrite = useCanWrite();
  const { see, undo: changes } = menuOf({ row, done, isNew: measure.by === "new", takenBack, canWrite: canWrite(node.rootId, node.id) });

  const showChanges = (version: number) => {
    opener.openNode(node.id);
    filesStore(workspace.id).openHistory(node.id, version);
  };
  const takeBack = () => {
    const ids = nodeIdsOf(row, done);
    // It asks, says what it did, and offers to put it back (features/changes).
    void undo(changes, { whileWorking: done.length > 0, onSettled: (settled) => setUndone(runId, ids, settled) });
  };
  return (
    <>
      <MenuItem icon={ArrowUpRight01Icon} onClick={onOpen}>
        Open
      </MenuItem>
      {see ? (
        <MenuItem icon={HistoryIcon} onClick={() => showChanges(see.version)}>
          See what changed
        </MenuItem>
      ) : null}
      {changes.length ? (
        <MenuItem icon={Undo02Icon} onClick={takeBack}>
          Undo
        </MenuItem>
      ) : null}
      <CopyLink item={item} tree={tree} />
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

/** A link to the thing itself, whatever is beside it here. */
function CopyLink({ item, tree }: { item: OpenItem; tree: TreeState }) {
  const { workspace } = useActiveWorkspace();
  const copy = () => {
    const opening = ownOpening(item, { tree });
    const url = opening.how === "go" ? urlIn(workspace.slug, opening.link ?? opening.to) : new URL(openingHref(workspace.slug, opening), window.location.origin).href;
    void navigator.clipboard.writeText(url).then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link"),
    );
  };
  return (
    <MenuItem icon={Link01Icon} onClick={copy}>
      Copy link
    </MenuItem>
  );
}

/**
 * What it made or changed that isn't a file: a routine, or what agents may do with an app account. What it
 * was before is on the thing's own page, which changes it back.
 */
export function ItemCard({ item, changes }: { item: DoneItem; changes: number | null }) {
  const items = useChatItems();
  const tree = useTreeState();
  const opener = useOpenItem();
  const [ref, seen] = useSeen();
  const opens = openItemOf(item);
  const open = () => opener.open(opens, { chat: items?.chatId });
  return (
    <div ref={ref} data-change-card={item.kind} className="min-w-0">
      <ThingCard
        icon={item.kind === "account" ? <AccountMark accountId={item.id} seen={seen} /> : <ColorIcon name="routines" size={16} />}
        title={item.name}
        // An account's name alone wouldn't say what of it changed.
        note={item.kind === "account" ? "Agent rules" : undefined}
        tags={<ChangeTags tags={changes === null ? NEW : [{ tone: "blue", text: changesText(changes) }]} />}
        render={<a href={opener.href(opens, { chat: items?.chatId })} onClick={(event) => openHere(event, open)} />}
        menu={
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowButton label={`More for ${item.name}`} />} />
            <DropdownMenuContent align="end" className="w-44">
              <MenuItem icon={ArrowUpRight01Icon} onClick={open}>
                Open
              </MenuItem>
              <CopyLink item={opens} tree={tree} />
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </div>
  );
}

/** The app's own mark, once the account says which app it is. */
function AccountMark({ accountId, seen }: { accountId: string; seen: boolean }) {
  const account = useQuery({ ...accountQuery(accountId), enabled: seen, staleTime: 60_000 }).data;
  return account ? <ProviderTile provider={account.provider} group={account.group} size={18} /> : <ColorIcon name="plugins" size={16} />;
}
