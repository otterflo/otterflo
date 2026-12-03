import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, GitBranchIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { orderedRoots } from "@/features/files/explorer-rows";
import { FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { settingsMembersQuery } from "@/features/settings/api";
import { PersonAvatar } from "@/features/settings/settings-page";
import { useAddToFiles, useRemoveFromFiles } from "./api";
import { folderNameProblem, joinPath, pathParts, repoName } from "./format";
import { GithubTile, PathChip, RepoFolderIcon } from "./github-bits";
import { repoFolders } from "./repo-folders";
import type { GithubRepository, RepoMount } from "./types";

/**
 * Add to Files (W113c): the folder a repo lives in. The approved default is the team folder plus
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
  return (
    <Dialog open={repository !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 px-5 pt-5 pb-0 sm:max-w-[560px]">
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

function AddToFilesForm({ repository, mounts, onAdded }: { repository: GithubRepository; mounts: readonly RepoMount[]; onAdded: (mount: RepoMount) => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { byRoot, order } = useTeamsByRoot();
  const navigate = useNavigate();
  const add = useAddToFiles(workspace.id);
  const remove = useRemoveFromFiles(workspace.id);
  const members = useQuery(settingsMembersQuery(workspace.id));
  const roots = useMemo(() => orderedRoots(state, order), [state, order]);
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
    <form
      className="flex flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex items-start gap-3 pr-8">
        <GithubTile size={32} />
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="text-base font-semibold">Add {repository.repo} to Files</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Pick the folder it lives in. Whoever can open that folder can work on the code.
          </DialogDescription>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between">
        <span id="add-to-files-folder" className="text-sm font-medium text-foreground">
          Folder
        </span>
        <button type="button" onClick={() => setNaming(true)} className="flex items-center gap-1 text-xs text-link hover:underline">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          New folder
        </button>
      </div>
      <div role="tree" aria-labelledby="add-to-files-folder" className="mt-2 flex max-h-[260px] flex-col overflow-y-auto rounded-lg border border-border p-1.5">
        {roots.map((root) => (
          <FolderRows
            key={root.id}
            node={root}
            depth={0}
            state={state}
            team={byRoot.get(root.id)}
            expanded={expanded}
            parentId={parentId}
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
      </div>

      <dl className="mt-4 grid grid-cols-[96px_1fr] items-center gap-x-2 gap-y-2.5 text-xs">
        <dt className="text-muted-foreground">Lives at</dt>
        <dd className="min-w-0">{path ? <PathChip path={path} team={team} /> : <span className="text-muted-foreground">Pick a folder</span>}</dd>
        <dt className="text-muted-foreground">Who can open it</dt>
        <dd className="flex min-w-0 items-center gap-2">
          {people.length > 0 ? (
            <span className="flex shrink-0 items-center gap-1">
              {people.slice(0, 3).map((person) => (
                <PersonAvatar key={person.userId} name={person.name} image={person.image} size={20} />
              ))}
            </span>
          ) : null}
          <span className="truncate text-sm text-foreground">
            {team ? `${team.name} team · ${team.memberCount} ${team.memberCount === 1 ? "person" : "people"}, and their agents` : "—"}
          </span>
        </dd>
        <dt className="text-muted-foreground">Shows branch</dt>
        <dd>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" type="button" className="font-mono" />}>
              <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
              {repository.defaultBranch}
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem className="font-mono">
                {repository.defaultBranch}
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden className="ml-auto size-3.5" />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </dd>
      </dl>
      {problem ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {problem}
        </p>
      ) : null}

      <DialogFooter className="-mx-5 mt-5 -mb-0 flex-row items-center px-5">
        <span className="flex min-w-0 flex-1 items-start gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.5} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          Git keeps this folder: changes go out as branches and pull requests.
        </span>
        <DialogClose render={<Button variant="outline" type="button" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" shortcut="mod+enter" loading={add.isPending} disabled={!path}>
          Add to Files
        </Button>
      </DialogFooter>
    </form>
  );
}

function FolderRows({
  node,
  depth,
  state,
  team,
  expanded,
  parentId,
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
  const indent = { paddingLeft: `${8 + depth * 22}px` };
  return (
    <>
      <div
        role="treeitem"
        aria-selected={false}
        aria-disabled={disabled || undefined}
        aria-expanded={children.length > 0 || node.id === parentId ? open : undefined}
        tabIndex={disabled ? -1 : 0}
        style={indent}
        onClick={() => (disabled ? undefined : onPick(node))}
        onKeyDown={(event) => {
          if (!disabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onPick(node);
          }
        }}
        className={cn(
          "flex h-[29px] shrink-0 items-center gap-2 rounded-md pr-2 text-sm outline-none",
          disabled ? "text-muted-foreground" : "cursor-default text-foreground hover:bg-accent focus-visible:bg-accent",
        )}
      >
        <span
          className="flex w-4 shrink-0 items-center justify-center text-muted-foreground"
          onClick={(event) => {
            event.stopPropagation();
            if (children.length > 0) onToggle(node);
          }}
        >
          {children.length > 0 && !repo ? (
            <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          ) : null}
        </span>
        {node.parentId === null ? (
          <TeamFolderSquare team={team ?? { color: "indigo" }} size={16} />
        ) : repo ? (
          <RepoFolderIcon className="size-4 text-muted-foreground" />
        ) : (
          <FolderIcon className="size-4 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        {repo ? <span className="shrink-0 text-xs text-muted-foreground">Already a repo</span> : null}
      </div>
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
      {node.id === parentId ? <NewFolderRow depth={depth + 1} name={name} naming={naming} onName={onName} onNamed={onNamed} /> : null}
    </>
  );
}

/** The repo's own folder, new, picked: its name, or a field while "New folder" names it. */
function NewFolderRow({ depth, name, naming, onName, onNamed }: { depth: number; name: string; naming: boolean; onName: (name: string) => void; onNamed: () => void }) {
  return (
    <div
      role="treeitem"
      aria-selected
      style={{ paddingLeft: `${8 + depth * 22}px` }}
      className="flex h-[29px] shrink-0 items-center gap-2 rounded-md bg-tint pr-2 text-sm text-tint-foreground"
    >
      <span className="w-4 shrink-0" />
      <RepoFolderIcon className="size-4 text-tint-foreground" />
      {naming ? (
        <input
          autoFocus
          aria-label="Folder name"
          value={name}
          onChange={(event) => onName(event.target.value)}
          onBlur={onNamed}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              onNamed();
            }
          }}
          className="h-5 min-w-0 flex-1 rounded-sm border border-border-focus bg-background px-1 text-sm text-foreground outline-none"
        />
      ) : (
        <span className="min-w-0 truncate font-medium">{name}</span>
      )}
      <span className="shrink-0 rounded-sm bg-background px-1.5 text-2xs font-medium text-tint-foreground">New</span>
      <span className="flex-1" />
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
    </div>
  );
}
