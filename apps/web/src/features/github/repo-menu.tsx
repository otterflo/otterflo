import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { defaultStringifySearch, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowUpRight01Icon, CodeIcon, FolderOpenIcon, Link01Icon, PlugSocketIcon, Unlink03Icon } from "@otterflo/ui/lib/icons";
import { CopyLinkItem, GithubItem, itemIcon } from "@/features/code/menu-items";
import { readChangesNow } from "@/features/code/use-changes";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at, urlIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useRemoveFromFiles } from "./api";
import { branchUrl, fileUrl } from "./format";
import { mainOf, searchOf, type RepoSpot } from "./repo-address";
import { repoLink } from "./repo-place";
import type { RepoMount } from "./types";

/**
 * ··· of a repository: on its page in Code, and in Files on its folder and its files. GitHub and the other
 * of the two places open at what is on screen, and so does a copied link.
 */
export function RepoMenu({ mount, spot, inFiles = false }: { mount: RepoMount; spot: Partial<RepoSpot>; inFiles?: boolean }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const navigate = useNavigate();
  const folder = nodeAtPath(tree, mount.path);
  const [asking, setAsking] = useState(false);
  const main = mainOf(mount);
  const { branch = main, folder: inside = "", file, tab } = spot;
  const github = file ? fileUrl(mount.repo, branch, file) : inside || branch !== main ? branchUrl(mount.repo, branch, inside) : `https://github.com/${mount.repo}`;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="w-56">
          <GithubItem url={tab === "pulls" ? `https://github.com/${mount.repo}/pulls` : tab === "branches" ? `https://github.com/${mount.repo}/branches` : github} />
          <CopyLinkItem address={() => `${urlIn(workspace.slug, at.repo({ id: mount.id, repo: mount.name }))}${defaultStringifySearch({ ...searchOf(spot, main) })}`} />
          <DropdownMenuSeparator />
          {inFiles ? (
            <DropdownMenuItem render={repoLink(mount, spot)}>
              {itemIcon(CodeIcon)}
              Open in Code
            </DropdownMenuItem>
          ) : folder ? (
            <DropdownMenuItem render={<Link {...at.file(folder)} />}>
              {itemIcon(FolderOpenIcon)}
              Open in Files
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem render={<Link {...at.githubPlugin()} />}>
            {itemIcon(PlugSocketIcon)}
            GitHub in Plugins
          </DropdownMenuItem>
          {canManageWorkspace(workspace.role) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setAsking(true)}>
                {itemIcon(Unlink03Icon)}
                Take out of Files…
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <TakeOutDialog mount={asking ? mount : null} onClose={() => setAsking(false)} onDone={() => void navigate(inFiles ? at.home() : at.repositories())} />
    </>
  );
}

/**
 * What the menu of its row in the tree has in place of a folder's: git owns the files, so nothing is made,
 * renamed or deleted there. Owners and admins can take the repo out.
 */
export function RepoRowItems({ mount, onOpen, onCopyLink, onTakeOut, children }: { mount: RepoMount; onOpen: () => void; onCopyLink: () => void; onTakeOut: () => void; /** Favorites. */ children?: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  return (
    <>
      <DropdownMenuItem onClick={onOpen}>
        {itemIcon(ArrowUpRight01Icon)}
        Open
        <DropdownMenuShortcut>↵</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem render={repoLink(mount)}>
        {itemIcon(CodeIcon)}
        Open in Code
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onCopyLink}>
        {itemIcon(Link01Icon)}
        Copy link
      </DropdownMenuItem>
      {children}
      {canManageWorkspace(workspace.role) ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onTakeOut}>
            {itemIcon(Unlink03Icon)}
            Take out of Files…
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}

/** Asks first, and says what goes: what Otterflo knows about the repository, but nothing that is on GitHub. */
export function TakeOutDialog({ mount, onClose, onDone }: { /** Null while nothing is asked. */ mount: RepoMount | null; onClose: () => void; onDone?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const remove = useRemoveFromFiles(workspace.id);
  // While it closes, the words stay those it had.
  const asked = useRef(mount);
  if (mount) asked.current = mount;
  const name = asked.current?.name;
  const takeOut = async () => {
    if (!mount) return;
    // Its folder goes with it, and may take the page this is on along before the answer is here.
    try {
      await remove.mutateAsync(mount.id);
      onClose();
      onDone?.();
      readChangesNow(queryClient, workspace.id);
      toast.success(`${mount.name} is out of Files`);
    } catch (error) {
      toast.error(`Couldn't take ${mount.name} out`, { description: failureText(error, "Try again in a moment.") });
    }
  };
  return (
    <AlertDialog open={mount !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Take {name} out of Files?</AlertDialogTitle>
          <AlertDialogDescription>
            Its folder and its merged changes leave Otterflo, chats and tasks lose their links to its branches, and what isn't on GitHub yet is lost. The code and the pull requests stay on GitHub.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={remove.isPending} onClick={() => void takeOut()}>
            Take out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
