import type { ChatBranch, Check, GitPushInput, MadeBy, OpenedPullRequest, PullRequestState, RepoMount, TaskBranch, Watch } from "./types";

/** `web` from `acme/web`. */
export function repoName(repo: string): string {
  return repo.slice(repo.lastIndexOf("/") + 1);
}

/** Where a repo lands unless somebody picks another place: the team folder plus the repo's name. */
export function suggestedPath(teamName: string, repo: string): string {
  return `/${teamName}/${repoName(repo)}`;
}

const inUrl = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

/** A branch on GitHub, or a folder of it. */
export const branchUrl = (repo: string, branch: string, folder = ""): string => `https://github.com/${repo}/tree/${inUrl(folder ? `${branch}/${folder}` : branch)}`;

/** A file at a branch on GitHub. */
export const fileUrl = (repo: string, branch: string, path: string): string => `https://github.com/${repo}/blob/${inUrl(`${branch}/${path}`)}`;

/** The workspace path a picked folder and a new name make. */
export function joinPath(folderPath: string, name: string): string {
  return `${folderPath.replace(/\/+$/, "")}/${name}`;
}

/** `Development / mobile`: a path as the chips write it, without the leading slash. */
export function pathParts(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function inside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** The repo folder at `path` or above it, if any: git owns everything inside one. */
export function mountContaining(mounts: readonly RepoMount[] | undefined, path: string | null | undefined): RepoMount | null {
  if (!mounts || !path) return null;
  return mounts.find((mount) => inside(path, mount.path)) ?? null;
}

/** The repo mounted exactly at `path`. */
export function mountAt(mounts: readonly RepoMount[] | undefined, path: string | null | undefined): RepoMount | null {
  if (!mounts || !path) return null;
  return mounts.find((mount) => mount.path === path) ?? null;
}

/** A name the folder picker refuses, or null (contracts/github.md, "Rules"). */
export function folderNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name the folder.";
  if (trimmed.includes("/")) return "A folder name can't hold a slash.";
  if (trimmed === "." || trimmed === "..") return "Pick another name.";
  if (trimmed.toLowerCase() === "tasks" || trimmed === ".git") return `"${trimmed}" is kept for Otterflo. Pick another name.`;
  if (new TextEncoder().encode(trimmed).length > 255) return "That name is too long.";
  return null;
}

// As the API counts them (FAILED_CONCLUSIONS, contracts/github.md, "Reads"): the checks "Fix the
// failing check" may name. A commit status that failed or errored comes as `failure`. Canceled
// doesn't count: a newer push or a person stopped it, which leaves nothing to fix in the code.
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

export function checkFailed(check: Check): boolean {
  return check.status === "completed" && FAILED.has(check.conclusion ?? "");
}

export function checkPassed(check: Check): boolean {
  return check.status === "completed" && !FAILED.has(check.conclusion ?? "");
}

/** Why a repo folder can't be read now, in its box (contracts/github.md, "Repo mounts": `statusReason`). */
export function disconnectedText(mount: Pick<RepoMount, "repo" | "statusReason">): string {
  if (mount.statusReason === "removed_from_app") {
    return `The GitHub App can't see ${mount.repo} anymore: it was removed from the app's repositories on GitHub. An owner or admin can share it with the app again on GitHub, or take it out of Files.`;
  }
  if (mount.statusReason === "suspended") return "The GitHub app is suspended on GitHub, so this repo can't be read. An owner or admin can unsuspend it on GitHub.";
  return "GitHub isn't connected right now, so this repo can't be read. An owner or admin can install the app again in Plugins, or take the repo out of Files.";
}

export interface CheckSummary {
  state: "none" | "running" | "passed" | "failed";
  failed: number;
  total: number;
  /** "1 of 4 failed on GitHub", "Checks passed", "2 checks running". */
  text: string;
  /** The short form a pull request row uses: "1 check failed". */
  short: string;
}

export function summarizeChecks(checks: readonly Check[] | null | undefined): CheckSummary {
  const all = checks ?? [];
  const failed = all.filter(checkFailed).length;
  const running = all.filter((check) => check.status !== "completed").length;
  const total = all.length;
  if (total === 0) return { state: "none", failed: 0, total: 0, text: "No checks on GitHub", short: "No checks" };
  if (failed > 0) {
    return { state: "failed", failed, total, text: `${failed} of ${total} failed on GitHub`, short: `${failed} ${failed === 1 ? "check" : "checks"} failed` };
  }
  if (running > 0) {
    const text = `${running} ${running === 1 ? "check" : "checks"} running`;
    return { state: "running", failed, total, text, short: text };
  }
  return { state: "passed", failed, total, text: "Checks passed", short: "Checks passed" };
}

/** The runner's `git_push` input, or null when it isn't one (or was cut short). */
export function readGitPush(input: unknown): GitPushInput | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (value.inputTruncated === true) return null;
  if (typeof value.repo !== "string" || typeof value.branch !== "string") return null;
  const commits = Array.isArray(value.commits)
    ? value.commits.flatMap((commit) => {
        if (!commit || typeof commit !== "object") return [];
        const { sha, subject } = commit as Record<string, unknown>;
        return typeof sha === "string" ? [{ sha, subject: typeof subject === "string" ? subject : "" }] : [];
      })
    : [];
  const files = Array.isArray(value.files) ? value.files.filter((file): file is string => typeof file === "string") : [];
  const number = (field: unknown, fallback: number) => (typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : fallback);
  return {
    repo: value.repo,
    branch: value.branch,
    commits,
    commitCount: number(value.commitCount, commits.length),
    files,
    fileCount: number(value.fileCount, files.length),
    forced: value.forced === true,
    ...(typeof value.baseBranch === "string" && value.baseBranch ? { baseBranch: value.baseBranch } : {}),
    ...(typeof value.additions === "number" ? { additions: value.additions } : {}),
    ...(typeof value.deletions === "number" ? { deletions: value.deletions } : {}),
  };
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** The question of a push: what pressing Push does, with the pull request it opens or updates. */
export function pushQuestion(push: Pick<GitPushInput, "commitCount">, pullRequest: { number: number } | null | undefined): string {
  const commits = plural(push.commitCount, "commit");
  return pullRequest ? `Push ${commits} to #${pullRequest.number}?` : `Push ${commits} and open a pull request?`;
}

/** The line once a branch is on GitHub: "Pushed 3 commits, opened #482". */
export function pushedLine(branch: Pick<TaskBranch, "commitsAhead" | "pullRequest">): string {
  const commits = branch.commitsAhead ? `Pushed ${plural(branch.commitsAhead, "commit")}` : "Pushed the branch";
  return branch.pullRequest ? `${commits}, opened #${branch.pullRequest.number}` : commits;
}

/** A chat's branch against its base: "3 commits ahead of main", "Not pushed yet", or waiting for the person's OK. */
export function aheadLine(branch: Pick<ChatBranch, "ahead" | "behind" | "baseBranch" | "pushedAt" | "waitingPush">): string {
  if (!branch.pushedAt && branch.waitingPush) return "Not pushed · waiting for your OK";
  if (!branch.pushedAt && !branch.ahead) return "Not pushed yet";
  if (branch.ahead === null) return "On GitHub";
  const ahead = branch.ahead > 0 ? `${plural(branch.ahead, "commit")} ahead of ${branch.baseBranch}` : `Even with ${branch.baseBranch}`;
  return branch.behind ? `${ahead}, ${branch.behind.toLocaleString("en-US")} behind` : ahead;
}

/** Why a watch stopped, in words, or null while it watches or was never on. */
export function watchStopText(watch: { on: boolean; stoppedReason: string | null } | null | undefined): string | null {
  if (!watch || watch.on) return null;
  switch (watch.stoppedReason) {
    case "merged":
      return "Stopped when it merged";
    case "closed":
      return "Stopped when it closed";
    case "no_progress":
      return "Stopped after 10 tries without new commits";
    case "turned_off":
      return "Turned off";
    case "no_access":
      return "Stopped: no access to the repo's folder";
    default:
      return null;
  }
}

/** What to say of a watch that ended by itself while there is still something to do. Null for any other. */
export function watchGaveUp(state: PullRequestState | undefined, watch: Watch | null | undefined): string | null {
  const gaveUp = state === "open" && (watch?.stoppedReason === "no_progress" || watch?.stoppedReason === "no_access");
  return gaveUp ? `Not watching · ${watchStopText(watch)}` : null;
}

/** A merged or closed pull request has nothing left to watch: the switch stays off. */
export function watchFinished(watch: Pick<Watch, "stoppedReason"> | null | undefined): boolean {
  return watch?.stoppedReason === "merged" || watch?.stoppedReason === "closed";
}

/** What Open pull request says once it answered: "Opened #482", or "#482 is already open". */
export function openedText(result: Pick<OpenedPullRequest, "number" | "alreadyOpen">): string {
  return result.alreadyOpen ? `#${result.number} is already open` : `Opened #${result.number}`;
}

/** "Claude Code for Alex", or the person's name. */
export function madeByText(by: MadeBy | null | undefined): string {
  if (!by) return "";
  const first = by.name.split(/\s+/)[0] ?? by.name;
  return by.agent ? `${by.agent.name} for ${first}` : by.name;
}

/** `ENG-12` from `otterflo/ENG-12-csv-export`, for a branch a task made; null for a chat's. */
export function taskIdFromBranch(branch: string): string | null {
  if (chatBranchName(branch)) return null;
  return /^otterflo\/([A-Za-z][A-Za-z0-9]*-\d+)(?:-|$)/.exec(branch)?.[1] ?? null;
}

/** Whether a branch is a chat's: `otterflo/chat-4f0e2a77-tidy-the-styles` (contracts/github.md, "Chats"). */
export function chatBranchName(branch: string): boolean {
  return /^otterflo\/chat-[0-9a-f]{8}(?:-[a-z0-9-]*)?$/.test(branch);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SHORT_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** A commit's date in a file list: "2 hours ago", "Yesterday", "Oct 30". */
export function commitDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  const age = now.getTime() - at.getTime();
  if (Number.isNaN(age)) return "";
  if (age < MINUTE) return "Just now";
  if (age < HOUR) return `${plural(Math.floor(age / MINUTE), "minute")} ago`;
  if (age < DAY) return `${plural(Math.floor(age / HOUR), "hour")} ago`;
  if (age < 2 * DAY) return "Yesterday";
  return SHORT_DAY.format(at);
}

/** A repo's last push in the Plugins table: "updated 2 hours ago", "updated yesterday". */
export function updatedAgo(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const age = now.getTime() - new Date(iso).getTime();
  if (Number.isNaN(age)) return null;
  if (age < HOUR) return "updated just now";
  if (age < DAY) return `updated ${plural(Math.floor(age / HOUR), "hour")} ago`;
  if (age < 2 * DAY) return "updated yesterday";
  return `updated ${plural(Math.floor(age / DAY), "day")} ago`;
}

/** The dot before a repo's language, in GitHub's colors for the common ones. */
export function languageColor(language: string | null | undefined): string {
  switch ((language ?? "").toLowerCase()) {
    case "typescript":
      return "#3178c6";
    case "javascript":
      return "#f1e05a";
    case "go":
      return "#00add8";
    case "astro":
      return "#ff5a03";
    case "swift":
      return "#f05138";
    case "python":
      return "#3572a5";
    case "rust":
      return "#dea584";
    case "kotlin":
      return "#a97bff";
    default:
      return "#8b8b94";
  }
}

/** What "Fix the failing check" claims: the API checks it on GitHub and tells the agent (contracts/github.md). */
export function fixClaim(check: Check, branch: Pick<TaskBranch, "pullRequest">): { pullRequest: number; check: string } | null {
  return branch.pullRequest ? { pullRequest: branch.pullRequest.number, check: check.name } : null;
}

// --- tabs: a file of a repo at a branch -----------------------------------------------------------

const CODE_TAB = "repo:";

/** A tab id for a repo's file at a branch: `repo:<mountId>:<ref>:<path>`. */
export function codeTabId(mountId: string, ref: string, path: string): string {
  return `${CODE_TAB}${mountId}:${encodeURIComponent(ref)}:${path}`;
}

export function isCodeTab(id: string | null | undefined): id is string {
  return typeof id === "string" && id.startsWith(CODE_TAB);
}

export function parseCodeTab(id: string | null | undefined): { mountId: string; ref: string; path: string } | null {
  if (!isCodeTab(id)) return null;
  const rest = id.slice(CODE_TAB.length);
  const first = rest.indexOf(":");
  const second = first < 0 ? -1 : rest.indexOf(":", first + 1);
  if (first <= 0 || second < 0) return null;
  const path = rest.slice(second + 1);
  if (!path) return null;
  return { mountId: rest.slice(0, first), ref: decodeURIComponent(rest.slice(first + 1, second)), path };
}

/** `csv.ts` from `src/export/csv.ts`. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The strip's checks line: the pull request's, else the pushed head's. */
export function stripChecks(branch: Pick<ChatBranch, "pullRequest" | "headChecks">): { state: "running" | "failed" | "passed"; text: string } | null {
  const checks = branch.pullRequest ? branch.pullRequest.checks : (branch.headChecks ?? null);
  if (checks === "pending") return { state: "running", text: "Checks running" };
  if (checks === "failing") return { state: "failed", text: "Checks failed" };
  if (checks === "passing") return { state: "passed", text: "Checks passed" };
  return null;
}
