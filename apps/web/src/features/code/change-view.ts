import type { TagTone } from "@otterflo/ui/components/tag";
import type { StateMark } from "@otterflo/ui/components/state-line";
import type { DiffFile } from "@/features/diff";
import { withoutLines } from "@/features/diff/model";
import { checkState, conflictFilesText, methodLabel, personName, splitPath } from "@/features/github/pull/format";
import type { MergeBox, PullCheck, PullChecksSummary, PullPage, PullPerson, Reviewer } from "@/features/github/pull/types";

/*
 * What a change's page says and which one button it leads with, from what GitHub answered and what this
 * person may do. Plain functions, so every state is tested for someone who may and someone who may not.
 */

/** Who a change is by: an agent for a person, or a person. */
export interface MadeBy {
  agent: { name: string } | null;
  person: { userId: string | null; name: string } | null;
}

/** "Otterflo, for you", "Otterflo, for Sam Taylor", "Dana Brooks", "You". Null when nobody knows. */
export function byWords(by: MadeBy | null, userId: string): string | null {
  if (!by) return null;
  const mine = by.person !== null && by.person.userId === userId;
  if (by.agent) return by.person ? `${by.agent.name}, for ${mine ? "you" : by.person.name}` : by.agent.name;
  return by.person ? (mine ? "You" : by.person.name) : null;
}

/** Who a pull request is by: the conversation it came from, else who opened it on GitHub. */
export function pullBy(page: Pick<PullPage, "madeBy" | "author">): MadeBy | null {
  if (page.madeBy?.agent || page.madeBy?.person) return page.madeBy;
  const author = page.author;
  if (!author) return null;
  const person = author.otterflo ? { userId: author.otterflo.userId, name: author.otterflo.name } : null;
  if (author.kind === "agent") return { agent: { name: author.agent?.name ?? "Otterflo" }, person };
  return { agent: null, person: person ?? { userId: null, name: author.name ?? author.login } };
}

// The button ------------------------------------------------------------------------------------------

export type ChangeAct =
  | "merge"
  | "auto_merge"
  | "fix_check"
  | "fix_conflicts"
  | "update_branch"
  | "ask_review"
  | "review"
  | "open_github"
  | "connect"
  | "reopen";

export interface ChangeButton {
  act: ChangeAct;
  label: string;
  /** White: it isn't what the page is for, or it leaves the app. The one filled button of a page is the one ⌘↵ presses. */
  quiet?: boolean;
  /** Why it can't be pressed yet. */
  waits?: string;
  /** Asked before it goes. */
  asks?: { title: string; text: string | null };
  /** `fix_check`: the check. */
  check?: string;
}

export interface ChangeView {
  tag: { tone: TagTone; text: string } | null;
  main: ChangeButton | null;
  second: ChangeButton | null;
  /** One line under the title: what is in the way, or who can do what this person can't. */
  note: string | null;
  /** It merges by itself: how, and whether this person may stop that. */
  merges: { text: string; cancel: boolean } | null;
}

/** Whether Merge is on the page, pressed at once or once GitHub lets it. */
export const offersMerge = ({ main, second }: Pick<ChangeView, "main" | "second">): boolean => main?.act === "merge" || second?.act === "merge";

/** GitHub can be connected here and isn't yet, or its sign-in ended. */
export const couldConnect = (page: Pick<PullPage, "viewer">): boolean => page.viewer.github.available && (!page.viewer.github.connected || page.viewer.github.needsReconnect);

/** Whether somebody asked this person to look at it, and they haven't yet. */
export function askedToReview(page: Pick<PullPage, "reviewers" | "viewer">): boolean {
  const { userId, github } = page.viewer;
  return page.reviewers.some(({ state, person, team }) => state === "waiting" && !team && (person.otterflo?.userId === userId || (github.login !== null && person.login === github.login)));
}

/** Whether the change is this person's own: they opened it, or an agent did for them. */
export function isOwn(page: Pick<PullPage, "madeBy" | "author" | "viewer">): boolean {
  return page.viewer.isAuthor || pullBy(page)?.person?.userId === page.viewer.userId;
}

const count = (number: number, one: string, many = `${one}s`) => `${number.toLocaleString("en-US")} ${number === 1 ? one : many}`;

function listOf(names: readonly string[]): string {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The checks that didn't pass, by name. */
const failedNames = (checks: PullChecksSummary) => checks.items.filter((check) => checkState(check) === "failed").map((check) => check.name);

/** What somebody should know before they merge, or null: a change that is ready and quiet merges at once. */
export function mergeQuestion(page: Pick<PullPage, "checks">, working: string | null): { title: string; text: string | null } | null {
  const { checks } = page;
  if (working) return { title: `${working} is still working on this`, text: "What it does from now on isn't in the merge." };
  if (checks.problem) return { title: "The checks couldn't be read", text: "Nobody knows whether they passed." };
  if (checks.failed > 0) {
    const names = failedNames(checks);
    return {
      title: names.length === 1 ? `The check "${names[0]}" failed` : `${count(checks.failed, "check")} failed`,
      text: `The repository doesn't require ${checks.failed === 1 ? "it" : "them"}.`,
    };
  }
  if (checks.running > 0) return { title: `${count(checks.running, "check is", "checks are")} still running`, text: `The repository doesn't require ${checks.running === 1 ? "it" : "them"}.` };
  return null;
}

/** Who may merge it, for someone who may not. */
function whoMerges(page: PullPage): string {
  const by = pullBy(page)?.person?.name;
  return by ? `${by}, an owner or an admin can merge this.` : "An owner or an admin can merge this.";
}

const NOTHING: ChangeView = { tag: null, main: null, second: null, note: null, merges: null };

/**
 * The page's one button, the tag beside its facts and the line under its title, from `merge.state`.
 * `working` is the name of an agent at work on it right now.
 */
export function changeView(page: PullPage, { working = null }: { working?: string | null } = {}): ChangeView {
  const { merge, viewer } = page;
  const can = (act: keyof typeof viewer.can) => Boolean(viewer.can[act]?.allowed);
  const github: ChangeButton = { act: "open_github", label: "Open on GitHub", quiet: true };

  if (page.state === "merged") return { ...NOTHING, tag: { tone: "green", text: "Merged" } };
  if (page.state === "closed") return { ...NOTHING, tag: { tone: "gray", text: "Closed" }, main: can("close") ? { act: "reopen", label: "Reopen", quiet: true } : null };

  const mayMerge = can("merge") && merge.methods.length > 0;
  /** What someone who can't merge gets in its place. */
  const notMine: Pick<ChangeView, "main" | "note"> = couldConnect(page)
    ? {
        main: { act: "connect", label: viewer.github.needsReconnect ? "Connect GitHub again" : "Connect GitHub", quiet: true },
        note: viewer.github.needsReconnect ? "Your GitHub sign-in ended. Connect it again to merge this as yourself." : "Connect GitHub to merge this as yourself.",
      }
    : { main: null, note: viewer.github.connected && viewer.can.merge?.reason ? viewer.can.merge.reason : whoMerges(page) };

  const found = ((): ChangeView => {
    switch (merge.state) {
      case "ready": {
        if (!mayMerge) return { ...NOTHING, ...notMine };
        const asks = mergeQuestion(page, working);
        return { ...NOTHING, main: { act: "merge", label: "Merge", ...(asks ? { asks } : {}) } };
      }
      case "checks_pending":
        if (merge.autoMerge.enabled) return NOTHING;
        if (!mayMerge) return { ...NOTHING, ...notMine };
        if (merge.autoMerge.shown && can("auto_merge")) return { ...NOTHING, main: { act: "auto_merge", label: "Merge when checks pass" } };
        return { ...NOTHING, main: { act: "merge", label: "Merge", waits: "Waiting for checks" } };
      case "checks_failed":
        return {
          ...NOTHING,
          tag: { tone: "red", text: "Check failed" },
          main: can("fix") && merge.failedCheck ? { act: "fix_check", label: "Fix with Otterflo", check: merge.failedCheck } : null,
        };
      case "conflicts": {
        const files = conflictFilesText(merge.conflicts && { ...merge.conflicts, files: merge.conflicts.files.map((path) => splitPath(path).name) });
        return {
          ...NOTHING,
          tag: { tone: "red", text: "Conflicts" },
          main: can("fix") ? { act: "fix_conflicts", label: "Fix with Otterflo" } : github,
          note: files ? `This and ${page.baseBranch} change the same lines in ${files}.` : `This and ${page.baseBranch} change the same lines.`,
        };
      }
      case "behind": {
        const newer = merge.behindBy ? `${page.baseBranch} has ${count(merge.behindBy, "newer commit")}.` : `${page.baseBranch} has newer commits.`;
        if (!can("update_branch")) return { ...NOTHING, ...notMine, note: `${newer} ${notMine.note}` };
        return { ...NOTHING, main: { act: "update_branch", label: "Update branch" }, note: `${newer} Checks run again after the update.` };
      }
      case "review_required": {
        const against = page.reviewers.filter((reviewer) => reviewer.state === "changes_requested").map((reviewer) => reviewerName(reviewer));
        const tag = against.length > 0 ? { tone: "gray" as const, text: "Changes requested" } : { tone: "gray" as const, text: "Needs a review" };
        const note = against.length > 0 ? `${listOf(against)} asked for changes.` : null;
        const asked = page.reviewers.some((reviewer) => reviewer.state === "waiting");
        const ask: ChangeButton | null = can("request_reviewers") ? { act: "ask_review", label: "Ask for a review", ...(asked || against.length > 0 ? { quiet: true } : {}) } : null;
        if (!isOwn(page) && can("approve")) return { ...NOTHING, tag, note, main: { act: "review", label: "Review" } };
        return { ...NOTHING, tag, note, main: ask };
      }
      case "blocked":
        return { ...NOTHING, main: github, note: merge.message ?? `GitHub blocks merging: one of ${page.repo}'s rules isn't met yet.` };
      case "draft":
        return { ...NOTHING, tag: { tone: "gray", text: "Draft" }, main: github, note: "A draft can't be merged. Mark it ready for review on GitHub first." };
      case "unknown":
        return mayMerge ? { ...NOTHING, main: { act: "merge", label: "Merge", waits: "GitHub is checking whether it can merge" } } : { ...NOTHING, ...notMine };
      // The page was read as open: GitHub has just merged or closed it, and the next answer says so.
      case "merged":
      case "closed":
        return NOTHING;
    }
  })();

  const view: ChangeView = { ...found, merges: merge.autoMerge.enabled ? { text: mergesText(merge, viewer.userId), cancel: can("auto_merge") } : null };

  // Somebody waits for this person's word: that comes before everything else they could do here.
  if (merge.state !== "draft" && askedToReview(page) && (can("approve") || can("review_comment"))) {
    const merges = view.main?.act === "merge" && !view.main.waits ? { ...view.main, quiet: true } : null;
    return { ...view, main: { act: "review", label: "Review" }, second: merges };
  }
  return view;
}

/** "Merges when checks pass · Squash and merge · set by you". */
function mergesText(merge: MergeBox, userId: string): string {
  const on = merge.autoMerge.enabled!;
  const by = on.by ? (on.by.otterflo?.userId === userId ? "you" : personName(on.by)) : null;
  return [merge.state === "review_required" ? "Merges when it is approved" : "Merges when checks pass", methodLabel(on.method), ...(by ? [`set by ${by}`] : [])].join(" · ");
}

// The lines --------------------------------------------------------------------------------------------

export interface LineWords {
  mark: StateMark;
  text: string;
  /** When it was known. */
  at: string | null;
}

/**
 * The checks in one line: "All 6 checks passed", "1 of 6 checks failed: build", "2 of 6 checks are still
 * running". Null without checks: whether none ran or none came yet, nobody can say, so the page doesn't.
 */
export function checksLine(checks: PullChecksSummary): LineWords | null {
  if (checks.problem) return { mark: "quiet", text: checks.problem.message, at: null };
  const { total, failed, running } = checks;
  if (total === 0) return null;
  const of = (some: number) => (total === 1 ? "1 check" : `${some} of ${total} checks`);
  if (failed > 0) {
    const names = failedNames(checks);
    return { mark: "fail", text: `${of(failed)} failed${names.length > 0 && names.length <= 2 ? `: ${names.join(" and ")}` : ""}`, at: running > 0 ? null : newest(checks.items) };
  }
  if (running > 0) return { mark: "running", text: `${of(running)} ${running === 1 ? "is" : "are"} still running`, at: null };
  const at = newest(checks.items);
  const states = checks.items.map(checkState);
  const skipped = states.filter((state) => state === "skipped").length;
  const canceled = states.filter((state) => state === "canceled").length;
  const passed = total - skipped - canceled;
  // A check that was skipped or canceled didn't pass, though GitHub lets the change through.
  if (skipped + canceled > 0) {
    const others = [...(skipped ? [`${skipped} skipped`] : []), ...(canceled ? [`${canceled} canceled`] : [])];
    return { mark: canceled > 0 || passed === 0 ? "quiet" : "ok", text: [...(passed ? [`${count(passed, "check")} passed`] : []), ...others].join(", "), at };
  }
  return { mark: "ok", text: total === 1 ? "The check passed" : total === 2 ? "Both checks passed" : `All ${total} checks passed`, at };
}

function newest(items: readonly PullCheck[]): string | null {
  return items.reduce<string | null>((latest, { completedAt }) => (completedAt && (!latest || completedAt > latest) ? completedAt : latest), null);
}

export function reviewerName(reviewer: Pick<Reviewer, "person" | "team">): string {
  return reviewer.team ? reviewer.team.name : personName(reviewer.person);
}

/** "Drew Ellis approved", "Drew Ellis was asked to look at it". */
export function reviewerLine(reviewer: Reviewer, viewer: PullPage["viewer"]): LineWords {
  const me = !reviewer.team && isViewer(reviewer.person, viewer);
  const who = me ? "You" : reviewerName(reviewer);
  const { at } = reviewer;
  switch (reviewer.state) {
    case "approved":
      return { mark: "ok", text: `${who} approved`, at };
    case "changes_requested":
      return { mark: "quiet", text: `${who} asked for changes`, at };
    case "commented":
      return { mark: "quiet", text: `${who} commented`, at };
    case "dismissed":
      return { mark: "quiet", text: `${me ? "Your" : `${who}'${/s$/i.test(who) ? "" : "s"}`} review doesn't count anymore`, at };
    case "waiting":
      return { mark: "quiet", text: me ? "You were asked to look at it" : `${who} was asked to look at it`, at };
  }
}

const isViewer = (person: PullPerson, viewer: PullPage["viewer"]) =>
  person.kind !== "agent" && (person.otterflo?.userId === viewer.userId || (viewer.github.login !== null && person.login === viewer.github.login));

// Plain words --------------------------------------------------------------------------------------------

/**
 * The first plain paragraph of a description, as text: what changed and why, before the lists. Never a
 * heading, a list, code, a picture or a table, and nothing after a last rule, where the app signs.
 */
export function plainStart(body: string): string | null {
  const text = body.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").replace(/(?:^|\n)(?:-{3,}|\*{3,}|_{3,})\n(?![\s\S]*\n(?:-{3,}|\*{3,}|_{3,})\n)[\s\S]*$/, "");
  let fenced = false;
  let paragraph: string[] = [];
  const done = () => {
    const words = inline(paragraph.join(" "));
    paragraph = [];
    return /[\p{L}\p{N}]/u.test(words) ? words : null;
  };
  for (const line of [...text.split("\n"), ""]) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      paragraph = [];
      continue;
    }
    if (fenced) continue;
    const starts = /^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||<\/?[a-z]|(?:[-*_]\s*){3,}$)|^(?: {4}|\t)/i.test(line);
    if (!line.trim() || starts) {
      const words = done();
      if (words) return words;
      continue;
    }
    // A line that is only bold is a heading in all but its sign.
    if (paragraph.length === 0 && /^\s*(\*\*|__).+\1:?\s*$/.test(line)) continue;
    paragraph.push(line.trim());
  }
  return null;
}

/** The description without the line the app signs it with, which the page says in its own way. Whatever else is under a last rule stays. */
export const withoutSignature = (body: string): string => body.replace(/\r\n?/g, "\n").replace(/(?:^|\n)-{3,}\n[^\n]*Opened by Otterflo\b[^\n]*\s*$/, "").trim();

/** Markdown inside a line, as the words a reader sees. */
function inline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/(`+)(.+?)\1/g, "$2")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s](?:[^*_]*[^*_\s])?)[*_](?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Files --------------------------------------------------------------------------------------------------

/**
 * A changed file's row: what changed in plain words with the file under it, or its name with its folder.
 * What happened to the file itself (new, deleted, renamed) is a fact after it.
 */
export function fileWords(file: Pick<DiffFile, "path" | "oldPath" | "status">, words?: Readonly<Record<string, string>> | null): { title: string; note: string[] } {
  const { dir, name } = splitPath(file.path);
  const what = words?.[file.path]?.trim();
  const happened = file.status === "added" ? "New" : file.status === "deleted" ? "Deleted" : file.status === "copied" ? "Copied" : file.status === "renamed" && file.oldPath ? renamedFrom(file.oldPath, file.path) : null;
  return { title: what || name, note: [...(what ? [name] : dir ? [dir] : []), ...(happened ? [happened] : [])] };
}

/** "Renamed from list.tsx", or "Moved from features/old" when only its folder is another. */
function renamedFrom(before: string, after: string): string {
  const old = splitPath(before);
  if (old.name !== splitPath(after).name) return `Renamed from ${old.name}`;
  return old.dir ? `Moved from ${old.dir}` : "Moved from the top folder";
}

const IS_TEST = /(?:^|\/)(?:__tests__|__snapshots__|tests?|spec|e2e)\/|[._-](?:test|spec|e2e)\.[a-z]+$|_test\.[a-z]+$/i;

/** Files as somebody reads a change: what does the work, then what checks it, then what a tool made. */
export function inReadingOrder<File extends Pick<DiffFile, "path" | "generated">>(files: readonly File[]): File[] {
  const place = (file: File) => (file.generated ? 2 : IS_TEST.test(file.path) ? 1 : 0);
  return [...files].sort((one, other) => place(one) - place(other));
}

/** The first file somebody can read: not made by a tool, not a picture, with lines in the answer. */
export const firstWithCode = (files: readonly DiffFile[]): DiffFile | null => files.find((file) => !file.generated && !file.binary && !withoutLines(file)) ?? null;
