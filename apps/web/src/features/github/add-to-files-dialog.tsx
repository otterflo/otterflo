import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FactList } from "@otterflo/ui/components/fact-list";
import { toast } from "@otterflo/ui/components/sonner";
import { Tree, TreeRow, TreeRowInput } from "@otterflo/ui/components/tree";
import { Add01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { orderedRoots } from "@/features/files/explorer-rows";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { FolderMark } from "@/features/files/folder-mark";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { settingsMembersQuery } from "@/features/settings/api";
import { PersonAvatar } from "@/features/settings/settings-page";
import { useAddToFiles, useRemoveFromFiles } from "./api";
import { folderNameProblem, joinPath, pathParts, plural, repoName } from "./format";
import { PathChip, RepoFolderIcon } from "./github-bits";
import { repoFolders } from "./repo-folders";
import type { GithubRepository, RepoMount } from "./types";

/**
 * Add to Files: the folder a repo lives in. The approved default is the team folder plus
 * the repo's name, as a new folder; whoever can open that folder can work on the code.
 */
export function AddToFilesDialog({
  repository,
  mounts,
  onClose,
  onAdded,
}: {
  repository: GithubRepository | null;
  mounts: readonly RepoMount[];
  onClose: () => void;
  onAdded: (mount: RepoMount) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={repository !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent ref={box} initialFocus={() => box.current?.querySelector<HTMLElement>("[role=treeitem][tabindex='0']")} className="sm:max-w-[520px]">
        {repository ? <AddToFilesForm key={repository.repo} repository={repository} mounts={mounts} onAdded={onAdded} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The team folder a repo goes in first: where the workspace keeps repos, else your first team. */
export function suggestedRoot(roots: readonly TreeNode[], teams: ReadonlyMap<string, Team>, mounts: readonly RepoMount[]): TreeNode | null {
  const count = new Map<string, number>();
  for (const mount of mounts) count.set(mount.teamId, (count.get(mount.teamId) ?? 0) + 1);
  const ranked = [...roots].sort((a, b) => (count.get(teams.get(b.id)?.id ?? "") ?? 0) - (count.get(teams.get(a.id)?.id ?? "") ?? 0));
  const best = ranked[0];
  if (best && (count.get(teams.get(best.id)?.id ?? "") ?? 0) > 0) return best;
  return roots.find((root) => teams.get(root.id)?.isMember && !teams.get(root.id)?.isGeneral) ?? roots[0] ?? null;
}

function pickable(node: TreeNode): boolean {
  return node.name.toLowerCase() !== "tasks";
}

export function AddToFilesForm({ repository, mounts, onAdded }: { repository: GithubRepository; mounts: readonly RepoMount[]; onAdded: (mount: RepoMount) => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { byRoot, order } = useTeamsByRoot();
  const navigate = useNavigate();
  const add = useAddToFiles(workspace.id);
  const remove = useRemoveFromFiles(workspace.id);
  const members = useQuery(settingsMembersQuery(workspace.id));
  // A repository belongs to a team, so nobody's own Private folder is offered.
  const roots = useMemo(() => orderedRoots(state, order).filter((root) => byRoot.has(root.id)), [state, order, byRoot]);
  const folders = useMemo(() => repoFolders(state, mounts), [state, mounts]);
  const [parentId, setParentId] = useState<string | null>(() => suggestedRoot(roots, byRoot, mounts)?.id ?? null);
  const [name, setName] = useState(repoName(repository.repo));
  const [naming, setNaming] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(parentId ? [parentId] : []));
  const [problem, setProblem] = useState<string | null>(null);

  const parent = parentId ? (state.nodes.get(parentId) ?? null) : null;
  const parentPath = parent ? pathOf(state, parent.id) : null;
  const path = parentPath ? joinPath(parentPath, name.trim()) : null;
  const team = parent ? byRoot.get(parent.rootId) : undefined;
  const people = (members.data ?? []).filter((member) => team?.isGeneral || member.teamIds?.includes(team?.id ?? ""));

  const pick = (node: TreeNode) => {
    setParentId(node.id);
    setExpanded((open) => new Set([...open, node.id]));
    setProblem(null);
  };
  const submit = () => {
    const nameProblem = folderNameProblem(name);
    if (nameProblem || !path) {
      setProblem(nameProblem ?? "Pick a folder.");
      return;
    }
    add.mutate(
      { repo: repository.repo, path },
      {
        onSuccess: (mount) => {
          onAdded(mount);
          void navigate(at.home());
          toast.success(`${repository.repo} is in Files`, {
            description: pathParts(mount.path).join(" / "),
            action: { label: "Undo", onClick: () => remove.mutate(mount.id, { onError: (error) => toast.error(error.message) }) },
          });
        },
        onError: (error) => setProblem(error.message),
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">Add {repository.repo} to Files</DialogTitle>
        <DialogDescription>Pick the folder it lives in. Whoever can open that folder can work on its code, in branches and pull requests.</DialogDescription>
      </DialogHeader>
      <form
        id={FORM}
        className="flex min-w-0 flex-col gap-[18px]"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span id={`${FORM}-folder`} className="text-sm font-medium text-foreground">
              Folder
            </span>
            <Button variant="ghost" size="sm" onClick={() => setNaming(true)} className="-mr-2 text-link hover:text-link focus-visible:text-link">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
              New folder
            </Button>
          </div>
          <Tree aria-labelledby={`${FORM}-folder`} className="max-h-[260px] overflow-y-auto rounded-[10px] border border-border p-1">
            {roots.map((root, index) => (
              <FolderRows
                key={root.id}
                node={root}
                depth={0}
                state={state}
                team={byRoot.get(root.id)}
                expanded={expanded}
                parentId={parentId}
                // Tab comes to one of the folders: the one that is picked, or else the first.
                tabbed={parentId ?? (index === 0 ? root.id : null)}
                name={name}
                naming={naming}
                isRepo={(node) => folders.mountOf(node) !== null}
                onPick={pick}
                onToggle={(node) =>
                  setExpanded((open) => {
                    const next = new Set(open);
                    if (next.has(node.id)) next.delete(node.id);
                    else next.add(node.id);
                    return next;
                  })
                }
                onName={(next) => {
                  setName(next);
                  setProblem(null);
                }}
                onNamed={() => setNaming(false)}
              />
            ))}
          </Tree>
          {problem ? (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          ) : null}
        </div>
        <FactList
          rows={[
            { label: "Lives at", value: path ? <PathChip path={path} team={team} /> : null },
            {
              label: "Who can open it",
              value: team ? (
                <span className="flex min-w-0 items-center gap-2">
                  {people.length > 0 ? (
                    <span className="flex shrink-0 items-center gap-1">
                      {people.slice(0, 3).map((person) => (
                        <PersonAvatar key={person.userId} name={person.name} image={person.image} size={20} />
                      ))}
                    </span>
                  ) : null}
                  <span className="min-w-0">{plural(team.memberCount, "person", "people")} and their agents</span>
                </span>
              ) : null,
            },
            { label: "Branch it shows", value: repository.defaultBranch },
          ]}
        />
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form={FORM} shortcut="mod+enter" loading={add.isPending} disabled={!path}>
          Add to Files
        </Button>
      </DialogFooter>
    </>
  );
}

const FORM = "add-to-files";

/** ↑ ↓ Home End move between the folders that can be picked, ← to the one around it, → into it. Says whether it did. */
function moveInTree(row: HTMLElement, key: string): boolean {
  const rows = [...(row.parentElement?.querySelectorAll<HTMLElement>("[role=treeitem][tabindex]") ?? [])];
  const at = rows.indexOf(row);
  const level = (each: HTMLElement | undefined) => Number(each?.getAttribute("aria-level"));
  const next: Record<string, HTMLElement | undefined> = {
    ArrowDown: rows[at + 1],
    ArrowUp: rows[at - 1],
    Home: rows[0],
    End: rows.at(-1),
    ArrowLeft: rows.slice(0, at).reverse().find((each) => level(each) < level(row)),
    ArrowRight: level(rows[at + 1]) > level(row) ? rows[at + 1] : undefined,
  };
  next[key]?.focus();
  return next[key] !== undefined;
}

function FolderRows({
  node,
  depth,
  state,
  team,
  expanded,
  parentId,
  tabbed,
  name,
  naming,
  isRepo,
  onPick,
  onToggle,
  onName,
  onNamed,
}: {
  node: TreeNode;
  depth: number;
  state: TreeState;
  team: Team | undefined;
  expanded: ReadonlySet<string>;
  parentId: string | null;
  tabbed: string | null;
  name: string;
  naming: boolean;
  isRepo: (node: TreeNode) => boolean;
  onPick: (node: TreeNode) => void;
  onToggle: (node: TreeNode) => void;
  onName: (name: string) => void;
  onNamed: () => void;
}) {
  const repo = isRepo(node);
  const children = childrenOf(state, node.id).filter((child) => child.kind === "folder" && !isDesignNode(child, state));
  const open = expanded.has(node.id) || node.id === parentId;
  const disabled = repo || !pickable(node);
  const holds = !repo && (children.length > 0 || node.id === parentId);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    const { key } = event;
    const opens = key === "ArrowRight" && holds && !open;
    const closes = key === "ArrowLeft" && children.length > 0 && expanded.has(node.id) && node.id !== parentId;
    if (key === "Enter" || key === " ") onPick(node);
    else if (opens || closes) onToggle(node);
    else if (!moveInTree(event.currentTarget, key)) return;
    event.preventDefault();
  };
  return (
    <>
      <TreeRow
        depth={depth}
        icon={node.parentId === null ? <TeamFolderSquare team={team ?? { color: "indigo" }} size={16} /> : repo ? <RepoFolderIcon className="size-4" /> : <FolderMark folder={node} state={state} />}
        expanded={holds ? open : undefined}
        onToggle={children.length > 0 ? () => onToggle(node) : undefined}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? undefined : node.id === tabbed ? 0 : -1}
        onClick={disabled ? undefined : () => onPick(node)}
        onKeyDown={disabled ? undefined : onKeyDown}
        trailing={repo ? <span className="text-xs text-muted-foreground">Already a repo</span> : null}
        className={disabled ? "text-muted-foreground hover:[--row:transparent]" : undefined}
      >
        {node.name}
      </TreeRow>
      {/* First in its folder, as a new one is in Files. */}
      {node.id === parentId ? <NewFolderRow depth={depth + 1} name={name} naming={naming} onName={onName} onNamed={onNamed} /> : null}
      {open && !repo
        ? children.map((child) => (
            <FolderRows
              key={child.id}
              node={child}
              depth={depth + 1}
              state={state}
              team={team}
              expanded={expanded}
              parentId={parentId}
              tabbed={tabbed}
              name={name}
              naming={naming}
              isRepo={isRepo}
              onPick={onPick}
              onToggle={onToggle}
              onName={onName}
              onNamed={onNamed}
            />
          ))
        : null}
    </>
  );
}

const intoView = (row: HTMLElement | null) => row?.scrollIntoView({ block: "nearest" });

/** The repository's own folder, new, where it will be: its name, or a field while "New folder" names it. */
function NewFolderRow({ depth, name, naming, onName, onNamed }: { depth: number; name: string; naming: boolean; onName: (name: string) => void; onNamed: () => void }) {
  return (
    <TreeRow ref={intoView} depth={depth} selected icon={<RepoFolderIcon className="size-4" />} trailing={<span className="text-xs text-muted-foreground">New</span>}>
      {naming ? (
        <TreeRowInput
          autoFocus
          aria-label="Folder name"
          value={name}
          onChange={(event) => onName(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={onNamed}
          // Done with the name, not with the window: before the window's own buttons hear the key.
          onKeyDownCapture={(event) => {
            if (composing(event.nativeEvent) || (event.key !== "Enter" && event.key !== "Escape")) return;
            event.preventDefault();
            event.stopPropagation();
            onNamed();
          }}
        />
      ) : (
        name
      )}
    </TreeRow>
  );
}
