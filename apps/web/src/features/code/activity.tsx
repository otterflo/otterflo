import { createRoute, lazyRouteComponent, notFound, type AnyRoute } from "@tanstack/react-router";
import { readRepoSearch } from "@/features/github/repo-address";
import { menuIcon } from "@/features/icons/drawings";
import { idFromSlug } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { changeFrom, changeTab, pullNumber } from "./address";
import { CodeSidePanel } from "./code-panel";

/** `?path=` opens the review page at a file, `?turn=` at what one message brought, `?commit=` at a commit. */
const validateReviewSearch = (search: Record<string, unknown>): { path?: string; turn?: string; commit?: string } => {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return { path: text(search.path), turn: text(search.turn), commit: text(search.commit) };
};

/** `?repo=` leaves one repository's changes in a list. */
const validateListSearch = (search: Record<string, unknown>): { repo?: string } => ({ repo: typeof search.repo === "string" && search.repo ? search.repo : undefined });

function checkRepoParam({ params }: { params: unknown }): void {
  if (!idFromSlug((params as { repo?: string }).repo)) throw notFound();
}

/** A pull request's number, and the page after it, as the address has them, or not found. */
function checkPullParams({ params }: { params: unknown }): void {
  const { number, pullTab } = params as { number?: string; pullTab?: string };
  if (pullNumber(number) === null || changeTab(pullTab) === null) throw notFound();
}

/** The same for a change without a pull request: whose work it is, and the page after it. */
function checkBranchParams({ params }: { params: unknown }): void {
  const { conversation, pullTab } = params as { conversation?: string; pullTab?: string };
  if (changeFrom(conversation) === null || changeTab(pullTab) === null) throw notFound();
}

/**
 * Code: the workspace's repositories, and the work people and agents do in them. Its lists are
 * `/code/open`, `/code/merged` and `/code/repositories`, a repository is `/repos/{repo}-{id}`, with where
 * somebody is in it as `?tab=`, `?branch=`, `?folder=`, `?path=` and what its pull requests are filtered by. A change is
 * `/repos/{repo}-{id}/pulls/{number}`, or `/repos/{repo}-{id}/changes/{task or chat}` while it has no pull
 * request, with its code at `/files`, `/turns` and `/commits` (contracts/web-addresses.md).
 */
export const codeActivity = defineActivity({
  id: "code",
  label: "Code",
  icon: menuIcon("code"),
  path: "/code",
  sidePanel: CodeSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({ getParentRoute: () => parent, path: "/code", component: lazyRouteComponent(() => import("./code-home"), "CodeHome") }),
    createRoute({ getParentRoute: () => parent, path: "/code/open", validateSearch: validateListSearch, component: lazyRouteComponent(() => import("./changes-list"), "OpenChanges") }),
    createRoute({ getParentRoute: () => parent, path: "/code/merged", validateSearch: validateListSearch, component: lazyRouteComponent(() => import("./changes-list"), "MergedChanges") }),
    createRoute({ getParentRoute: () => parent, path: "/code/repositories", component: lazyRouteComponent(() => import("./repositories-list"), "RepositoriesPage") }),
    createRoute({
      getParentRoute: () => parent,
      path: "/repos/$repo",
      validateSearch: readRepoSearch,
      beforeLoad: checkRepoParam,
      component: lazyRouteComponent(() => import("./repo-page"), "RepoPage"),
    }),
    createRoute({ getParentRoute: () => parent, path: "/repos/$repo/pulls/$number", beforeLoad: checkPullParams, component: lazyRouteComponent(() => import("./change-page"), "ChangePage") }),
    createRoute({
      getParentRoute: () => parent,
      path: "/repos/$repo/pulls/$number/$pullTab",
      validateSearch: validateReviewSearch,
      beforeLoad: checkPullParams,
      component: lazyRouteComponent(() => import("./review-page"), "ReviewPage"),
    }),
    createRoute({ getParentRoute: () => parent, path: "/repos/$repo/changes/$conversation", beforeLoad: checkBranchParams, component: lazyRouteComponent(() => import("./branch-page"), "BranchPage") }),
    createRoute({
      getParentRoute: () => parent,
      path: "/repos/$repo/changes/$conversation/$pullTab",
      validateSearch: validateReviewSearch,
      beforeLoad: checkBranchParams,
      component: lazyRouteComponent(() => import("./branch-review"), "BranchReview"),
    }),
  ],
});
