/*
 * The parts of a repository's page (contracts/github.md, "The repo page"): Code, Pull requests, Issues
 * and Branches, as GitHub's. The address says which (`?tab=pulls`), so a link opens it and Back goes to
 * the part before; Code is the address alone. Plain functions, tested without a DOM.
 */

export type RepoTab = "code" | "pulls" | "issues" | "branches";

/**
 * Issues (contracts/github-issues.md, "Web") aren't built yet: until they are, they stay out of the
 * switch and `?tab=issues` shows Code. `repo-content.tsx` says where they go.
 */
export const ISSUES_TAB_READY = false;

/** What the switch offers, in order; Issues keep their place between Pull requests and Branches. */
export function repoTabs(issues: boolean = ISSUES_TAB_READY): RepoTab[] {
  return issues ? ["code", "pulls", "issues", "branches"] : ["code", "pulls", "branches"];
}

/** The part an address's `?tab=` names; Code for anything else, Issues too until they are built. */
export function repoTabOf(value: unknown, issues: boolean = ISSUES_TAB_READY): RepoTab {
  return typeof value === "string" && (repoTabs(issues) as string[]).includes(value) ? (value as RepoTab) : "code";
}

/**
 * `?tab=` as an address keeps it: a part other than Code, else nothing. Issues are kept even while they
 * are hidden: a link to them works the day they are there.
 */
export function repoTabParam(value: unknown): Exclude<RepoTab, "code"> | undefined {
  return value === "pulls" || value === "issues" || value === "branches" ? value : undefined;
}

/** The address's `tab` for a part picked: none for Code. */
export const tabSearch = (tab: RepoTab): Exclude<RepoTab, "code"> | undefined => (tab === "code" ? undefined : tab);
