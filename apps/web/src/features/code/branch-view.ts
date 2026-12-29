import type { ChatBranch, Check, TaskBranch } from "@/features/github/types";
import { checkFailed, checkPassed, plural, watchGaveUp, watchStopText } from "@/features/github/format";
import type { PullCheck, PullChecksSummary } from "@/features/github/pull/types";
import { checksLine, type LineWords } from "./change-view";
import type { WatchChoice } from "./menu-items";

/*
 * What the page of a change says while it has no pull request: the work of a chat or a task on a branch
 * of its own. Plain functions, as for a pull request (./change-view.ts).
 */

/** What is known of such a branch, whichever conversation it is of. */
export interface BranchFacts {
  branch: string;
  base: string;
  /** Its newest work that is on GitHub got there then. Null while none is. */
  pushedAt: string | null;
  /** The one it had, or has. */
  pull: { number: number; state: "open" | "closed" | "merged" } | null;
  /** Its checks in a line, and each of them where the answer has them. */
  checks: { line: LineWords; items: readonly PullCheck[] } | null;
}

const WORDS: Record<NonNullable<ChatBranch["headChecks"]>, LineWords> = {
  passing: { mark: "ok", text: "Checks passed", at: null },
  failing: { mark: "fail", text: "Checks failed", at: null },
  pending: { mark: "running", text: "Checks are still running", at: null },
};

/** A chat's branch. Its checks come as one word. */
export function chatBranchFacts({ branch, baseBranch, pushedAt, pullRequest, headChecks }: ChatBranch): BranchFacts {
  return { branch, base: baseBranch, pushedAt, pull: pullRequest, checks: headChecks ? { line: WORDS[headChecks], items: [] } : null };
}

/** A task's branch. None known and none there are the same silence: nobody can say which it is. */
export function taskBranchFacts({ branch, baseBranch, pushedAt, pullRequest, checks }: TaskBranch): BranchFacts {
  const items = (checks ?? []).map(asPullCheck);
  const line = checksLine(summaryOf(checks ?? [], items));
  return { branch, base: baseBranch, pushedAt, pull: pullRequest, checks: line ? { line, items } : null };
}

/** A check of a branch in the shape of a pull request's. Whether one is required is only known of those. */
const asPullCheck = (check: Check): PullCheck => ({
  id: check.name,
  kind: "check_run",
  name: check.name,
  status: check.status === "completed" || check.status === "queued" ? check.status : "in_progress",
  conclusion: check.conclusion,
  required: null,
  url: check.url,
  startedAt: null,
  completedAt: check.completedAt ?? null,
  durationSeconds: null,
  summary: check.summary ?? null,
  annotations: null,
  logAvailable: false,
});

const summaryOf = (checks: readonly Check[], items: PullCheck[]): PullChecksSummary => ({
  total: checks.length,
  passed: checks.filter(checkPassed).length,
  failed: checks.filter(checkFailed).length,
  running: checks.filter(({ status }) => status !== "completed").length,
  items,
});

export interface BranchView {
  /** Whether the page leads with "Open pull request". */
  opens: boolean;
  /** Under the title: why there is no button. */
  note: string | null;
}

/**
 * What to do with it. A chat's person opens the pull request when they want to; a task's opens by itself
 * once its agent is done. `mayOpen` is for the chat's person, owners and admins; `person` is that
 * person's name for the others.
 */
export function branchView(
  facts: Pick<BranchFacts, "pushedAt" | "base">,
  { ofTask, working, mayOpen, person = null }: { ofTask: boolean; /** The agent at work on it, by name. */ working: string | null; mayOpen: boolean; person?: string | null },
): BranchView {
  // An agent that another one started works into that one's branch.
  if (ofTask && facts.base.startsWith("otterflo/")) return { opens: false, note: `It goes into ${facts.base}, and has no pull request of its own.` };
  if (ofTask && working) return { opens: false, note: `It opens a pull request when ${working} is done.` };
  if (!facts.pushedAt) return { opens: false, note: "Not on GitHub yet" };
  if (ofTask) return { opens: false, note: "On GitHub, without a pull request" };
  if (!mayOpen) return { opens: false, note: `${person ? `${person}, an owner` : "An owner"} or an admin can open a pull request.` };
  return { opens: true, note: null };
}

/**
 * The pull request a branch's page leads on to, or null while the page is right: it has an open one, or
 * had one and nothing was done since. Work after a merge is a change again, and has the list's own row.
 */
export function leadsTo(pull: BranchFacts["pull"], workSince: boolean): number | null {
  return pull && (pull.state === "open" || !workSince) ? pull.number : null;
}

/** A push of a task's agent that waits for an OK. */
export interface WaitingPush {
  commitCount: number;
  /** Whether it is the reader's to give, else whose it is. */
  mine: boolean;
  person: string;
}

/** Under a task's card of its change: how it gets a pull request, or why nobody watches the one it has. Null when there is nothing to add. */
export function taskChangeLine(branch: TaskBranch, { waiting, working }: { waiting: WaitingPush | null; /** The agent at work on the task, by name. */ working: string | null }): string | null {
  const pull = branch.pullRequest;
  if (waiting) {
    const commits = `${plural(waiting.commitCount, "commit")}, not pushed yet`;
    return pull ? commits : `${commits}. A pull request opens when ${waiting.mine ? "you OK" : `${waiting.person} OKs`} the push.`;
  }
  return pull ? watchGaveUp(pull.state, branch.watch) : branchView(taskBranchFacts(branch), { ofTask: true, working, mayOpen: false }).note;
}

/** Whether its agent goes on with a task's pull request by itself, for the card's menu. Null when there is nothing left to watch. */
export const taskWatch = ({ pullRequest, watch }: Pick<TaskBranch, "pullRequest" | "watch">, onChange?: (on: boolean) => void): WatchChoice | null =>
  pullRequest?.state === "open" && watch ? { on: watch.on, stopped: watchStopText(watch), onChange } : null;
