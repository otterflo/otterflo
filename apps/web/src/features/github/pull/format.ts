import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { readStored, writeStored } from "@/lib/local-storage";
import type { DiffAnchor, DiffFile, MergeBox, MergeMethod, PullAbility, PullCheck, PullPerson, PullViewer, TimelineItem } from "./types";

/*
 * A pull request's words (contracts/pull-request-review.md): plain functions, so the tests need no DOM.
 * What its page says about merging it and about its people is in features/code/change-view.ts.
 */

// Time ----------------------------------------------------------------------------------------------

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

/** The line under a comment box: "Shows as you on GitHub" or "Shows as Alex Morgan via Otterflo". */
export function showsAsText(viewer: Pick<PullViewer, "name">, ability: PullAbility | undefined): string | null {
  if (!ability) return null;
  if (ability.actsAs === "person") return "Shows as you on GitHub";
  if (ability.actsAs === "app") return `Shows as ${viewer.name} via Otterflo`;
  return null;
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

// Tasks ---------------------------------------------------------------------------------------------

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

// A review ------------------------------------------------------------------------------------------

export type ReviewChoice = "comment" | "approve" | "request_changes";

export const REVIEW_CHOICES: ReadonlyArray<{ choice: ReviewChoice; event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES"; action: "review_comment" | "approve" | "request_changes" }> = [
  { choice: "comment", event: "COMMENT", action: "review_comment" },
  { choice: "approve", event: "APPROVE", action: "approve" },
  { choice: "request_changes", event: "REQUEST_CHANGES", action: "request_changes" },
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

/** Whether a review can go: an allowed choice, with words or a draft for anything but an approval. */
export function canSubmitReview(viewer: Pick<PullViewer, "can" | "isAuthor">, choice: ReviewChoice, body: string, drafts: number): boolean {
  if (choiceBlocked(viewer, choice)) return false;
  if (choice === "approve") return true;
  return body.trim().length > 0 || drafts > 0;
}

// Merging -------------------------------------------------------------------------------------------

/** A way to merge, as GitHub names it. */
export function methodLabel(method: MergeMethod): string {
  return method === "squash" ? "Squash and merge" : method === "merge" ? "Create a merge commit" : "Rebase and merge";
}

/** "2 commits become one", "Keeps every commit", "Replays commits onto main". */
export function methodHint(method: MergeMethod, commits: number, baseBranch: string): string {
  if (method === "squash") return commits === 1 ? "Its commit goes in as one" : `${plural(commits, "commit")} become one`;
  if (method === "merge") return "Keeps every commit";
  return `Replays commits onto ${baseBranch}`;
}

const METHOD_KEY = (mountId: string) => `otterflo.merge-method.${mountId}`;
const isMethod = (value: unknown): value is MergeMethod => value === "squash" || value === "merge" || value === "rebase";

/** How a change merges: the way last used in this repo on this device, when the repo still allows it, else its first. */
export function mainMethod(mountId: string, methods: readonly MergeMethod[]): MergeMethod | null {
  return pickedMethod(mountId, methods) ?? methods[0] ?? null;
}

/** The one somebody picked for this repository on this device, or null: nobody did, or it isn't allowed anymore. */
export function pickedMethod(mountId: string, methods: readonly MergeMethod[]): MergeMethod | null {
  const remembered = readStored<MergeMethod | null>(METHOD_KEY(mountId), null, (value): value is MergeMethod | null => value === null || isMethod(value));
  return remembered && methods.includes(remembered) ? remembered : null;
}

export function rememberMethod(mountId: string, method: MergeMethod): void {
  writeStored(METHOD_KEY(mountId), method);
}

/** "src/middleware/rate-limit.ts", "a.ts, b.ts and 2 more". */
export function conflictFilesText(conflicts: MergeBox["conflicts"]): string | null {
  if (!conflicts || conflicts.files.length === 0) return null;
  const files = conflicts.files;
  if (conflicts.more > 0) return `${files.join(", ")} and ${conflicts.more} more`;
  if (files.length === 1) return files[0]!;
  return `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}`;
}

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
