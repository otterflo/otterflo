import type { DiffFile } from "@/features/diff";
import { BRANCH_FILES, rateLimitLine, TURN_FILES } from "@/features/github/changes/fixtures";
import { minutesAgo, NOW, PAGE_READY } from "@/features/github/pull/fixtures";
import { BranchDocument, type BranchDocumentProps } from "./branch-page";
import { branchView, chatBranchFacts, taskBranchFacts } from "./branch-view";
import type { AtWork } from "./change-head";
import { CameFromLine } from "./change-talk";

/*
 * Changes without a pull request, on made-up data: `/dev/code?show=branch&state=local`.
 */

const nothing = () => undefined;
const context = async (_file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rateLimitLine(from + i));
const CHAT = { mountId: "app", repo: "acme/acme-app", path: "/Development/acme-app", branch: "otterflo/chat-4f0e2a77-slow-customer-list", baseBranch: "main", ahead: 2, behind: 0, pushedSha: null, pushedAt: null, pullRequest: null, watch: { on: false, stoppedReason: null, wakes: 0 } };
const ON_GITHUB = { ...CHAT, pushedAt: minutesAgo(12), headChecks: "passing" as const };
const checks = PAGE_READY.checks.items.map(({ name, status, conclusion, url, completedAt }) => ({ name, status, conclusion, url, completedAt }));
const TASK = { mountId: "app", repo: "acme/acme-app", path: "/Development/acme-app", branch: "otterflo/ACME-142-slow-customer-list", baseBranch: "main", pushedSha: "3f2a1c9", pushedAt: minutesAgo(12), pullRequest: null, checks };
const WORK: AtWork = { runId: "run-1", agent: "Otterflo", words: { state: "working", text: "Otterflo is still working on this" }, helpers: 0, onStop: nothing, onAnswer: nothing, stopping: false };

const mine = { ofTask: false, working: null, mayOpen: true };
const ofTask = { ofTask: true, working: null, mayOpen: false };
const from = <CameFromLine from={{ taskId: null, taskTitle: null, taskStatus: null, chatId: "chat-1", chatTitle: "Slow customer list" }} onChat={nothing} />;
const fromTask = <CameFromLine from={{ taskId: "ACME-142", taskTitle: "Slow customer list", taskStatus: "in_progress", chatId: null, chatTitle: null }} taskLink={<a href="/dev/code" />} />;

const LONG = "Return Retry-After on every rate-limited response, for the public API, the internal one and the two that partners still use";

export const BRANCHES: Record<string, Partial<BranchDocumentProps>> = {
  pushed: { facts: chatBranchFacts(ON_GITHUB), view: branchView(chatBranchFacts(ON_GITHUB), mine), from },
  opening: { facts: chatBranchFacts(ON_GITHUB), view: branchView(chatBranchFacts(ON_GITHUB), mine), opening: true, from },
  local: { facts: chatBranchFacts(CHAT), view: branchView(chatBranchFacts(CHAT), mine), from },
  working: { facts: chatBranchFacts(CHAT), view: branchView(chatBranchFacts(CHAT), { ...mine, working: "Otterflo" }), atWork: WORK, from },
  asks: { facts: chatBranchFacts(CHAT), view: branchView(chatBranchFacts(CHAT), { ...mine, working: "Otterflo" }), atWork: { ...WORK, words: { state: "asks", text: "Push 2 commits" } }, from },
  shared: { facts: chatBranchFacts({ ...ON_GITHUB, headChecks: "failing" }), view: branchView(chatBranchFacts(ON_GITHUB), { ...mine, mayOpen: false, person: "Sam Taylor" }), by: "Otterflo, for Sam Taylor" },
  task: { facts: taskBranchFacts(TASK), view: branchView(taskBranchFacts(TASK), { ...ofTask, working: "Otterflo" }), atWork: WORK, from: fromTask },
  "task-done": { facts: taskBranchFacts(TASK), view: branchView(taskBranchFacts(TASK), ofTask), from: fromTask },
  "task-inside": { facts: taskBranchFacts({ ...TASK, baseBranch: "otterflo/ACME-140-customers", pushedAt: null, checks: null }), view: branchView({ pushedAt: null, base: "otterflo/ACME-140-customers" }, ofTask), from: fromTask },
  loading: { files: { error: null, retry: nothing, expected: 3 } },
  failed: { files: { error: "GitHub didn't answer in time.", retry: nothing } },
  nothing: { files: { data: { files: [], moreFiles: { count: 0, additions: 0, deletions: 0 } }, error: null, retry: nothing } },
  long: { title: LONG, facts: chatBranchFacts({ ...ON_GITHUB, branch: "otterflo/chat-4f0e2a77-return-retry-after-on-every-rate-limited-response-for-the-public-and-the-internal-api" }), view: branchView(chatBranchFacts(ON_GITHUB), mine), repo: "acme/the-api-that-everything-else-is-built-on", name: "the-api-that-everything-else-is-built-on" },
};

export function BranchScene() {
  const query = new URLSearchParams(window.location.search);
  const state = query.get("state") ?? "pushed";
  const props: BranchDocumentProps = {
    id: "branch",
    title: "The customer list opens faster",
    repo: "acme/acme-app",
    name: "acme-app",
    by: "Otterflo, for you",
    at: minutesAgo(12),
    now: NOW,
    facts: chatBranchFacts(ON_GITHUB),
    view: branchView(chatBranchFacts(ON_GITHUB), mine),
    onOpenPull: nothing,
    opening: false,
    atWork: null,
    detailed: query.has("detailed"),
    files: { data: { files: [...TURN_FILES, ...BRANCH_FILES.slice(-2)], moreFiles: { count: 0, additions: 0, deletions: 0 } }, error: null, retry: nothing },
    loadContext: context,
    reviewLink: <a href="/dev/code?show=review" />,
    ...BRANCHES[state],
  };
  return (
    <div className="flex h-screen flex-col bg-background">
      <BranchDocument {...props} />
    </div>
  );
}
