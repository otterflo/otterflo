import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { readStored, writeStored } from "@/lib/local-storage";
import type {
  BodyBy,
  DiffAnchor,
  DiffFile,
  FileViewed,
  MergeBox,
  MergeLine,
  MergeMethod,
  PullAbility,
  PullCheck,
  PullChecksSummary,
  PullPage,
  PullPerson,
  PullViewer,
  ReviewerState,
  TimelineItem,
} from "./types";

/*
 * The pull request page's words, as G3 and G4 draw them (contracts/pull-request-review.md,
 * "The page (boards)"): plain functions, so the tests need no DOM.
 */

// Time ----------------------------------------------------------------------------------------------

/** "just now", "20 min ago", "1 hr ago", "yesterday", "Dec 3". */
export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return "yesterday";
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** "48s", "1m 12s", "1h 3m". */
export function duration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole}s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes}m ${whole % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Alex Morgan" → "Alex". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** The first 7 characters of a commit id. */
export const shortSha = (sha: string) => sha.slice(0, 7);

// People --------------------------------------------------------------------------------------------

/**
 * How a person on GitHub reads: an agent's comment through the app as its agent for its person
 * ("Otterflo" "for Alex"), a person's through the app as "Alex Morgan" "via Otterflo", anyone
 * else by their Otterflo name, else GitHub's name, else their login.
 */
export function personLabel(person: PullPerson | null | undefined): { name: string; suffix: string | null } {
  if (!person) return { name: "Someone", suffix: null };
  if (person.kind === "agent") {
    const agent = person.agent?.name ?? "Otterflo";
    const owner = person.otterflo?.name ?? person.name;
    return { name: agent, suffix: owner ? `for ${firstName(owner)}` : null };
  }
  const name = person.otterflo?.name ?? person.name ?? person.login;
  if (person.kind === "via_otterflo") return { name, suffix: "via Otterflo" };
  return { name, suffix: null };
}

/** The label as one line: "Otterflo for Alex", "Alex Morgan via Otterflo", "Dana Brooks". */
export function personText(person: PullPerson | null | undefined): string {
  const { name, suffix } = personLabel(person);
  return suffix ? `${name} ${suffix}` : name;
}

/** A person's name for a sentence: their Otterflo name, GitHub's name or their login. */
export function personName(person: PullPerson | null | undefined): string {
  if (!person) return "Someone";
  if (person.kind === "agent") return personText(person);
  return person.otterflo?.name ?? person.name ?? person.login;
}

/** A stable index from 0 to 7 for a face's color, from the login. */
export function colorIndex(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) | 0;
  return Math.abs(hash) % 8;
}

// Header --------------------------------------------------------------------------------------------

export type PullStateChip = { label: "Open" | "Draft" | "Merged" | "Closed"; tone: "open" | "draft" | "merged" | "closed" };

export function stateChip(page: Pick<PullPage, "state" | "draft">): PullStateChip {
  if (page.state === "merged") return { label: "Merged", tone: "merged" };
  if (page.state === "closed") return { label: "Closed", tone: "closed" };
  return page.draft ? { label: "Draft", tone: "draft" } : { label: "Open", tone: "open" };
}

/**
 * Who opened it (MadeBy, contracts/github.md, "Reads"): "Otterflo" "for Alex Morgan · opened 20
 * min ago" for a conversation's pull request; for anyone else's, their name.
 */
export function madeByLine(page: Pick<PullPage, "madeBy" | "author" | "createdAt">, now?: Date): { strong: string; rest: string; agent: { id: string; name: string } | null } {
  const opened = `opened ${ago(page.createdAt, now)}`;
  const by = page.madeBy;
  if (by?.agent) return { strong: by.agent.name, rest: `${by.person ? `for ${by.person.name} ` : ""}· ${opened}`, agent: by.agent };
  if (by?.person) return { strong: by.person.name, rest: `· ${opened}`, agent: null };
  const { name, suffix } = personLabel(page.author);
  return { strong: name, rest: `${suffix ? `${suffix} ` : ""}· ${opened}`, agent: page.author?.kind === "agent" ? page.author.agent : null };
}

/** Under Review changes: who a review goes out as ("as alexmorgan", "as Alex Morgan via Otterflo"), or null. */
export function reviewAsText(viewer: Pick<PullViewer, "name" | "github" | "can">, fallbackLogin?: string | null): string | null {
  const ability = viewer.can.review_comment;
  if (ability?.actsAs === "app") return `as ${viewer.name} via Otterflo`;
  const login = viewer.github.login ?? fallbackLogin ?? null;
  return login ? `as ${login}` : null;
}

/** The line under a comment box: "Shows as you on GitHub" or "Shows as Alex Morgan via Otterflo". */
export function showsAsText(viewer: Pick<PullViewer, "name">, ability: PullAbility | undefined): string | null {
  if (!ability) return null;
  if (ability.actsAs === "person") return "Shows as you on GitHub";
  if (ability.actsAs === "app") return `Shows as ${viewer.name} via Otterflo`;
  return null;
}

// Description ---------------------------------------------------------------------------------------

/**
 * The description card's line (G4): how the description was written. `strong` is drawn darker
 * before the rest; `mark` is the face beside it.
 */
export function bodyByLine(bodyBy: BodyBy | null, now?: Date): { strong: string | null; rest: string; mark: "otterflo" | "agent" | "person" | "github" } | null {
  if (!bodyBy) return null;
  const when = bodyBy.at ? ` · ${ago(bodyBy.at, now)}` : "";
  const agent = bodyBy.agent?.name ?? null;
  const name = bodyBy.name ?? "Someone";
  switch (bodyBy.source) {
    case "opened":
      return { strong: "Otterflo", rest: `wrote this from the run and the diff${when}`, mark: "otterflo" };
    case "summary":
      return { strong: null, rest: `From ${agent ?? bodyBy.name ?? "the agent"}'s summary of the run${when}`, mark: "agent" };
    case "agent":
      return { strong: agent ?? name, rest: `wrote this${when}`, mark: "agent" };
    case "ai":
      return { strong: null, rest: `Rewritten with AI by ${name}${when}`, mark: "person" };
    case "person":
      return { strong: null, rest: `Edited by ${name}${when}`, mark: "person" };
    case "github":
      return { strong: name, rest: `wrote this on GitHub${when}`, mark: "github" };
  }
}

// Checks --------------------------------------------------------------------------------------------

const FAILED = new Set(["failure", "timed_out", "action_required", "startup_failure", "error"]);

export type CheckState = "passed" | "failed" | "running" | "queued" | "skipped" | "canceled" | "neutral";

export function checkState(check: Pick<PullCheck, "status" | "conclusion">): CheckState {
  if (check.status === "queued") return "queued";
  if (check.status !== "completed") return "running";
  const conclusion = (check.conclusion ?? "").toLowerCase();
  if (conclusion === "success") return "passed";
  if (FAILED.has(conclusion)) return "failed";
  if (conclusion === "cancelled" || conclusion === "canceled") return "canceled";
  if (conclusion === "skipped") return "skipped";
  return "neutral";
}

/** "Passed · 1m 12s", "Failed · 2 errors", "Running", "Queued". */
export function checkText(check: PullCheck): string {
  const state = checkState(check);
  const took = duration(check.durationSeconds);
  switch (state) {
    case "passed":
      return took ? `Passed · ${took}` : "Passed";
    case "failed":
      return check.annotations ? `Failed · ${check.annotations}` : took ? `Failed · ${took}` : "Failed";
    case "running":
      return "Running";
    case "queued":
      return "Queued";
    case "skipped":
      return "Skipped";
    case "canceled":
      return "Canceled";
    case "neutral":
      return took ? `Done · ${took}` : "Done";
  }
}

/** The rail's count: "2 of 3 passed", "All passed", or "No checks". */
export function checksCountText(checks: Pick<PullChecksSummary, "total" | "passed">): string {
  if (checks.total === 0) return "No checks";
  if (checks.passed === checks.total) return "All passed";
  return `${checks.passed} of ${checks.total} passed`;
}

// Reviewers -----------------------------------------------------------------------------------------

export const REVIEWER_STATE: Record<ReviewerState, string> = {
  waiting: "Waiting",
  commented: "Commented",
  approved: "Approved",
  changes_requested: "Changes requested",
  dismissed: "Dismissed",
};

/** A linked task's status as Tasks names it ("In review"), or the API's word. */
export function taskStatusText(status: string | null | undefined): string | null {
  if (!status) return null;
  return taskStatusLabels[status as TaskStatus] ?? status.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());
}

// Files ---------------------------------------------------------------------------------------------

/** The blob a viewed mark is for: the file's new blob, or its old one when it was deleted. */
export function blobShaFor(file: Pick<DiffFile, "status" | "newSha" | "oldSha">): string | null {
  return file.status === "deleted" ? file.oldSha : (file.newSha ?? file.oldSha);
}

/** "1 of 3 viewed" and the share for the bar; a stale mark (the file changed since) isn't viewed. */
export function viewedProgress(files: readonly Pick<DiffFile, "path">[], viewed: Readonly<Record<string, FileViewed>> | undefined): { viewed: number; total: number; text: string; share: number } {
  const count = files.filter((file) => isViewed(viewed?.[file.path])).length;
  const total = files.length;
  return { viewed: count, total, text: `${count} of ${total} viewed`, share: total ? count / total : 0 };
}

export const isViewed = (mark: FileViewed | undefined): boolean => Boolean(mark?.viewed && !mark.stale);

/** "Add a comment on line 42", "Add a comment on lines 40 to 42". */
export function draftLineText(anchor: Pick<DiffAnchor, "line" | "startLine">): string {
  if (anchor.startLine !== undefined && anchor.startLine !== anchor.line) {
    const [from, to] = anchor.startLine < anchor.line ? [anchor.startLine, anchor.line] : [anchor.line, anchor.startLine];
    return `Add a comment on lines ${from} to ${to}`;
  }
  return `Add a comment on line ${anchor.line}`;
}

/** "src/middleware" and "rate-limit.ts". */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? { dir: "", name: path } : { dir: path.slice(0, slash), name: path.slice(slash + 1) };
}

// Review changes ------------------------------------------------------------------------------------

export type ReviewChoice = "comment" | "approve" | "request_changes";

export const REVIEW_CHOICES: ReadonlyArray<{ choice: ReviewChoice; label: string; hint: string; event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES"; action: "review_comment" | "approve" | "request_changes" }> = [
  { choice: "comment", label: "Comment", hint: "Feedback without a decision", event: "COMMENT", action: "review_comment" },
  { choice: "approve", label: "Approve", hint: "Ready to merge", event: "APPROVE", action: "approve" },
  { choice: "request_changes", label: "Request changes", hint: "Needs work before merging", event: "REQUEST_CHANGES", action: "request_changes" },
];

/** Why a choice can't be picked: the viewer's ability's reason ("Connect GitHub to approve as yourself"), or null. */
export function choiceBlocked(viewer: Pick<PullViewer, "can" | "isAuthor">, choice: ReviewChoice): string | null {
  const action = REVIEW_CHOICES.find((one) => one.choice === choice)!.action;
  const ability = viewer.can[action];
  if (choice === "approve" && viewer.isAuthor) return ability?.reason ?? "You can't approve your own pull request.";
  if (!ability || ability.allowed) return null;
  if (choice === "approve") return ability.reason ?? "Connect GitHub to approve as yourself";
  return ability.reason ?? "You can't do this here.";
}

/** Whether Submit review can go: an allowed choice, and Comment and Request changes need words or a draft. */
export function canSubmitReview(viewer: Pick<PullViewer, "can" | "isAuthor">, choice: ReviewChoice, body: string, drafts: number): boolean {
  if (choiceBlocked(viewer, choice)) return false;
  if (choice === "approve") return true;
  return body.trim().length > 0 || drafts > 0;
}

/** "Adds 1 draft comment", "Adds 3 draft comments", or null without one. */
export function draftCountText(count: number): string | null {
  return count > 0 ? `Adds ${plural(count, "draft comment")}` : null;
}

// Merging -------------------------------------------------------------------------------------------

/** Each method's words in the split button's menu. */
export function methodLabel(method: MergeMethod): string {
  return method === "squash" ? "Squash and merge" : method === "merge" ? "Create a merge commit" : "Rebase and merge";
}

/** The main button's words: "Merge" for a merge commit, as GitHub's button says. */
export function methodButton(method: MergeMethod): string {
  return method === "merge" ? "Merge" : methodLabel(method);
}

/** "2 commits become one", "Keeps every commit", "Replays commits onto main". */
export function methodHint(method: MergeMethod, commits: number, baseBranch: string): string {
  if (method === "squash") return commits === 1 ? "Its commit goes in as one" : `${plural(commits, "commit")} become one`;
  if (method === "merge") return "Keeps every commit";
  return `Replays commits onto ${baseBranch}`;
}

/** The split button's menu: only the repo's methods, in its order, the chosen one checked. */
export function methodChoices(methods: readonly MergeMethod[], chosen: MergeMethod, commits: number, baseBranch: string): Array<{ method: MergeMethod; label: string; hint: string; selected: boolean }> {
  return methods.map((method) => ({ method, label: methodLabel(method), hint: methodHint(method, commits, baseBranch), selected: method === chosen }));
}

const METHOD_KEY = (mountId: string) => `otterflo.merge-method.${mountId}`;
const isMethod = (value: unknown): value is MergeMethod => value === "squash" || value === "merge" || value === "rebase";

/** The split button's main action: the method last used in this repo on this device, when the repo still allows it, else the first. */
export function mainMethod(mountId: string, methods: readonly MergeMethod[]): MergeMethod | null {
  const remembered = readStored<MergeMethod | null>(METHOD_KEY(mountId), null, (value): value is MergeMethod | null => value === null || isMethod(value));
  if (remembered && methods.includes(remembered)) return remembered;
  return methods[0] ?? null;
}

export function rememberMethod(mountId: string, method: MergeMethod): void {
  writeStored(METHOD_KEY(mountId), method);
}

export type MergeTone = "success" | "warning" | "destructive" | "muted" | "merged";

/** The box's look and words in each state, the API's own title and message first. */
export function mergeBoxView(page: Pick<PullPage, "merge" | "baseBranch" | "repo" | "mergedBy" | "reviewers">): { tone: MergeTone; title: string; message: string | null } {
  const merge = page.merge;
  const base = page.baseBranch;
  const title = (fallback: string) => merge.title || fallback;
  switch (merge.state) {
    case "ready":
      return { tone: "success", title: title("Ready to merge"), message: merge.message };
    case "checks_pending":
      return { tone: "muted", title: title("Checks running"), message: merge.message ?? "Waiting for checks" };
    case "checks_failed":
      return { tone: "destructive", title: title(merge.failedCheck ? `A required check failed: ${merge.failedCheck}` : "A required check failed"), message: merge.message };
    case "review_required": {
      const requester = page.reviewers.find((reviewer) => reviewer.state === "changes_requested");
      return { tone: "warning", title: title(requester ? `Changes requested by ${personName(requester.person)}` : "Waiting for an approval"), message: merge.message };
    }
    case "blocked":
      return { tone: "muted", title: title("Can't merge yet"), message: merge.message ?? `GitHub blocks merging: one of ${page.repo}'s rules isn't met yet.` };
    case "behind":
      return { tone: "warning", title: title(`This branch is ${plural(merge.behindBy ?? 0, "commit")} behind ${base}`), message: merge.message };
    case "conflicts":
      return { tone: "destructive", title: title(`Conflicts with ${base}`), message: merge.message };
    case "draft":
      return { tone: "muted", title: title("This pull request is a draft."), message: merge.message };
    case "unknown":
      return { tone: "muted", title: title("Checking whether it can merge…"), message: merge.message };
    case "merged": {
      const by = merge.mergedBy ?? page.mergedBy;
      const how = merge.mergedWith ? ` · ${methodLabel(merge.mergedWith)}` : "";
      return { tone: "merged", title: title(by ? `Merged by ${personName(by)}${how}` : `Merged${how}`), message: merge.message };
    }
    case "closed":
      return { tone: "destructive", title: title("Closed"), message: merge.message };
  }
}

/** "in src/middleware/rate-limit.ts", "in a.ts, b.ts and 2 more". */
export function conflictFilesText(conflicts: MergeBox["conflicts"]): string | null {
  if (!conflicts || conflicts.files.length === 0) return null;
  const files = conflicts.files;
  if (conflicts.more > 0) return `${files.join(", ")} and ${conflicts.more} more`;
  if (files.length === 1) return files[0]!;
  return `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}`;
}

/** "Merges when checks pass · Squash and merge · set by Alex Morgan". */
export function autoMergeText(autoMerge: MergeBox["autoMerge"]): string | null {
  const on = autoMerge.enabled;
  if (!on) return null;
  return `Merges when checks pass · ${methodLabel(on.method)}${on.by ? ` · set by ${personName(on.by)}` : ""}`;
}

/** A status line's icon: passed, failed or still waiting. */
export const lineTone = (line: Pick<MergeLine, "ok">): "ok" | "fail" | "pending" => (line.ok === true ? "ok" : line.ok === false ? "fail" : "pending");

/** Whether the merge button can go now. */
export function canMergeNow(page: Pick<PullPage, "merge" | "viewer" | "state">): boolean {
  return page.state === "open" && page.merge.state === "ready" && Boolean(page.viewer.can.merge?.allowed) && page.merge.methods.length > 0;
}

/** Which states draw the merge button at all (disabled while it waits). */
export const SHOWS_MERGE_BUTTON = new Set<MergeBox["state"]>(["ready", "checks_pending", "checks_failed", "review_required"]);

// Timeline ------------------------------------------------------------------------------------------

/** A timeline row's words: who (darker), then what, then a detail (an excerpt, the checks' names). */
export function timelineText(item: TimelineItem): { who: string | null; what: string; detail: string | null } {
  const who = item.by ? personText(item.by) : null;
  const detail = item.detail ?? {};
  const excerpt = typeof detail.excerpt === "string" && detail.excerpt ? `“${detail.excerpt}”` : null;
  switch (item.kind) {
    case "opened":
      return { who, what: "opened this pull request", detail: null };
    case "pushed": {
      const commits = Array.isArray(detail.commits) ? detail.commits.length : 0;
      return { who, what: commits ? `pushed ${plural(commits, "commit")}` : "pushed", detail: null };
    }
    case "force_pushed":
      return { who, what: "force-pushed the branch", detail: null };
    case "commented":
      return { who, what: "commented", detail: excerpt };
    case "reviewed": {
      const state = String(detail.state ?? "").toLowerCase();
      const what = state === "approved" ? "approved" : state === "changes_requested" ? "requested changes" : state === "dismissed" ? "had a review dismissed" : "reviewed";
      return { who, what, detail: excerpt };
    }
    case "review_requested": {
      const reviewer = detail.reviewer;
      const name = typeof reviewer === "string" ? reviewer : reviewer && typeof reviewer === "object" ? personName(reviewer as PullPerson) : null;
      return { who, what: name ? `asked ${name} for a review` : "asked for a review", detail: null };
    }
    case "checks": {
      const names = Array.isArray(detail.names) ? detail.names.filter((name): name is string => typeof name === "string").join(", ") : null;
      return { who: null, what: detail.state === "failed" ? "Checks failed" : "Checks passed", detail: names || null };
    }
    case "ready_for_review":
      return { who, what: "marked this ready for review", detail: null };
    case "converted_to_draft":
      return { who, what: "turned this into a draft", detail: null };
    case "auto_merge_enabled":
      return { who, what: "set it to merge when checks pass", detail: null };
    case "merged": {
      const method = isMethod(detail.method) ? ` · ${methodLabel(detail.method)}` : "";
      return { who, what: `merged this${method}`, detail: null };
    }
    case "closed":
      return { who, what: "closed this", detail: null };
    case "reopened":
      return { who, what: "reopened this", detail: null };
  }
}

/** A `pushed` item's commits, for the sha chips (at most 3). */
export function pushedCommits(item: TimelineItem): Array<{ sha: string; subject: string }> {
  const commits = item.detail?.commits;
  if (!Array.isArray(commits)) return [];
  return commits
    .filter((commit): commit is { sha: string; subject: string } => Boolean(commit) && typeof (commit as { sha?: unknown }).sha === "string")
    .slice(0, 3);
}
