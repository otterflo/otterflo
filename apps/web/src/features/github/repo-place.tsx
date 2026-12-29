import { cloneElement, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { LinkTo } from "@/features/code/link-words";
import { filesStore } from "@/features/files/files-store";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { codeTabId } from "./format";
import { DEFAULT_PULL_FILTERS } from "./pull-list/api";
import type { PullListFilters } from "./pull-list/types";
import { mainOf, searchOf, spotOf, type RepoSearch, type RepoSpot } from "./repo-address";
import { repoTabOf, tabSearch } from "./repo-tabs";
import type { RepoMount } from "./types";

/*
 * Where somebody is in a repository, and how they get to another place in it. In Code all of it is in the
 * address, so a link shows the same and Back goes a step back. In Files the repository is a folder among
 * others, and a file of it opens in a tab of its own: there only the part is in the address.
 */

export interface RepoPlace extends RepoSpot {
  /** A folder closes the file that was open, a branch leaves both as they are. */
  go: (to: Partial<RepoSpot>) => void;
  /** The same as a link, where it has an address. */
  link: ((to: Partial<RepoSpot>) => LinkTo) | null;
}

/** What leads to another place in the repository: a link where that has an address, else a button. */
export function PlaceLink({ place, to, children, ...props }: { place: RepoPlace; to: Partial<RepoSpot>; className?: string; title?: string; children: ReactNode; "aria-label"?: string }) {
  if (place.link) return cloneElement(place.link(to), props, children);
  return (
    <button type="button" onClick={() => place.go(to)} {...props}>
      {children}
    </button>
  );
}

type Named = Pick<RepoMount, "id" | "name" | "defaultBranch">;

/** A link to a repository's page in Code, or to a place in it. */
export const repoLink = (mount: Named, to: Partial<RepoSpot> = {}): LinkTo => <Link {...at.repo({ id: mount.id, repo: mount.name })} search={searchOf(to, mainOf(mount)) as never} />;

/** On the repository's page in Code. */
export function useRepoInCode(mount: Named): RepoPlace {
  const search = useSearch({ strict: false }) as RepoSearch;
  const navigate = useNavigate();
  const main = mainOf(mount);
  const onTo = (to: Partial<RepoSpot>) => ((before: object) => ({ ...before, ...searchOf(to, main) })) as never;
  return {
    ...spotOf(search, main),
    // Back leaves a list that was only filtered. It turns back one that was turned to its next page.
    go: (to) => void navigate({ to: ".", search: onTo(to), replace: to.pulls !== undefined && !to.pulls.cursor }),
    link: (to) => <Link {...at.repo({ id: mount.id, repo: mount.name })} search={onTo(to)} />,
  };
}

/** Which pull requests showed last in each repository's folder. In Files it is a tab, found again as it was left. */
const leftAt = new Map<string, PullListFilters>();

/** On the repository's folder in Files. */
export function useRepoInFiles(mount: Pick<RepoMount, "id" | "defaultBranch">): RepoPlace {
  const { workspace } = useActiveWorkspace();
  const { tab } = useSearch({ strict: false }) as RepoSearch;
  const navigate = useNavigate();
  const [files, setFiles] = useState({ branch: mainOf(mount), folder: "" });
  const [pulls, setPulls] = useState(() => leftAt.get(mount.id) ?? DEFAULT_PULL_FILTERS);
  return {
    tab: repoTabOf(tab),
    ...files,
    file: null,
    pulls,
    go: (to) => {
      const branch = to.branch ?? files.branch;
      if (to.file) filesStore(workspace.id).openFile(codeTabId(mount.id, branch, to.file));
      else setFiles({ branch, folder: to.folder ?? files.folder });
      if (to.pulls) {
        leftAt.set(mount.id, to.pulls);
        setPulls(to.pulls);
      }
      if (to.tab) void navigate({ to: ".", search: ((before: object) => ({ ...before, tab: tabSearch(to.tab!) })) as never });
    },
    link: null,
  };
}
