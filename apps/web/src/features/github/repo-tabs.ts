/*
 * The repo page's tabs (G9, G12, contracts/github.md, "The repo page"): Code, Pull requests,
 * Issues and Branches, as GitHub's. The tab lives in the repo folder's address (`?tab=pulls`), so a
 * link opens it and Back goes to the tab before; Code is the folder's address alone. Plain
 * functions, tested without a DOM.
 */

export type RepoTab = "code" | "pulls" | "issues" | "branches";

/**
 * The Issues tab waits for stream I's `RepoIssuesTab` (`features/github/issues/repo-issues-tab.tsx`,
 * contracts/github-issues.md, "Web"): until it ships the tab stays out of the row, and
 * `?tab=issues` shows Code. Stream I turns this on and renders its tab where `repo-view.tsx` says.
 */
export const ISSUES_TAB_READY = false;

/** The row's tabs, in order; Issues keeps its place between Pull requests and Branches. */
export function repoTabs(issues: boolean = ISSUES_TAB_READY): RepoTab[] {
  return issues ? ["code", "pulls", "issues", "branches"] : ["code", "pulls", "branches"];
}

/** The tab an address's `?tab=` names; Code for anything else, Issues included until it ships. */
export function repoTabOf(value: unknown, issues: boolean = ISSUES_TAB_READY): RepoTab {
  return typeof value === "string" && (repoTabs(issues) as string[]).includes(value) ? (value as RepoTab) : "code";
}

/**
 * `?tab=` as the files routes keep it (features/files/workbench.ts): a tab other than Code, else
 * nothing, so Code's address is the folder's own. Issues is kept even while hidden: its link
 * works the day the tab ships.
 */
export function repoTabParam(value: unknown): Exclude<RepoTab, "code"> | undefined {
  return value === "pulls" || value === "issues" || value === "branches" ? value : undefined;
}

/** The address's `tab` for a tab picked: none for Code. */
export const tabSearch = (tab: RepoTab): Exclude<RepoTab, "code"> | undefined => (tab === "code" ? undefined : tab);
