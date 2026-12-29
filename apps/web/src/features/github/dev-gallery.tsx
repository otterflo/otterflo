import { useState, type ReactNode } from "react";
import type { CardLink } from "@/features/code/change-item";
import { RunGroupGallery } from "@/features/tasks/dev-run-groups";
import type { RunApproval, RunView } from "@/features/tasks/run-events";
import type { Run } from "@/features/tasks/types";
import { ChatBranches } from "./chat-branches";
import { CHAT_BRANCH, TURN_REPO, UNDO_CONFLICT, UNDO_DONE } from "./changes/fixtures";
import { TurnChangesCard } from "./changes/turn-changes-card";
import type { TurnUndo } from "./changes/types";
import { withWatch } from "./api";
import { CheckFailedCard, CodeCard, GitPushApprovalCard, PushedRow, type CodeCardProps } from "./task-code";
import type { ChatBranch, Check, TaskBranch, Watch } from "./types";

/*
 * Development only (`/dev/github`, registered only in dev builds): where code shows outside Code. A
 * chat's branches, what a turn changed, a task's code and its watch, and running several tasks at once,
 * in every state, with made-up data, for review and screenshots. The screens themselves read the API
 * (contracts/github.md, "Repo work in every conversation"). Code's own pages are in `/dev/code`.
 */

const NOW = new Date();
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const PULL = { number: 482, url: "https://github.com/acme/web/pull/482", title: "Add CSV export to orders", state: "open" as const, draft: false };
const ON: Watch = { on: true, stoppedReason: null, wakes: 0 };

const branch = (overrides: Partial<ChatBranch>): ChatBranch => ({
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/chat-3f9a12bc-csv-export",
  baseBranch: "main",
  ahead: 3,
  behind: 0,
  pushedSha: "d".repeat(40),
  pushedAt: minutesAgo(4),
  pullRequest: null,
  watch: { on: false, stoppedReason: null, wakes: 0 },
  ...overrides,
});

const STRIPS: Array<{ id: string; title: string; branches: ChatBranch[]; canAct?: boolean; opening?: string }> = [
  { id: "strip-pushed", title: "Pushed, no pull request yet", branches: [branch({})] },
  { id: "strip-head-checks", title: "Pushed, checks running on the head", branches: [branch({ headChecks: "pending" })] },
  { id: "strip-waiting", title: "Not pushed, waiting for your OK", branches: [branch({ pushedAt: null, pushedSha: null, ahead: null, waitingPush: true })] },
  { id: "strip-opening", title: "Opening the pull request", branches: [branch({})], opening: "m1" },
  { id: "strip-read-only", title: "Someone who only reads the chat", branches: [branch({}), branch({ mountId: "m2", repo: "acme/api", path: "/Development/api", pullRequest: { ...PULL, number: 77, title: "Export endpoint", checks: "passing" }, watch: ON })], canAct: false },
  { id: "strip-open", title: "Open, a check failing, watching", branches: [branch({ pullRequest: { ...PULL, checks: "failing" }, watch: ON })] },
  { id: "strip-draft", title: "Draft, checks running", branches: [branch({ pullRequest: { ...PULL, draft: true, checks: "pending" }, watch: ON })] },
  { id: "strip-no-progress", title: "Stopped after 10 wakes without new commits", branches: [branch({ pullRequest: { ...PULL, checks: "failing" }, watch: { on: false, stoppedReason: "no_progress", wakes: 10 } })] },
  { id: "strip-merged", title: "Merged", branches: [branch({ ahead: 0, pullRequest: { ...PULL, state: "merged", checks: "passing" }, watch: { on: false, stoppedReason: "merged", wakes: 1 } })] },
  { id: "strip-closed", title: "Closed without merging", branches: [branch({ pullRequest: { ...PULL, state: "closed", checks: null }, watch: { on: false, stoppedReason: "closed", wakes: 0 } })] },
  { id: "strip-turned-off", title: "Turned off", branches: [branch({ pullRequest: { ...PULL, checks: "passing" }, watch: { on: false, stoppedReason: "turned_off", wakes: 0 } })] },
  { id: "strip-no-access", title: "No access to the repo's folder", branches: [branch({ pullRequest: { ...PULL, checks: "passing" }, watch: { on: false, stoppedReason: "no_access", wakes: 2 } })] },
];

const page = (href: string): CardLink => ({ href, onOpen: () => undefined, address: href });
const TURNS: Array<{ id: string; title: string; undo?: TurnUndo; canAct?: boolean; loading?: boolean; named?: boolean; files?: number }> = [
  { id: "turn", title: "The run's person, on GitHub already" },
  { id: "turn-other", title: "Somebody else, in a chat that changed several repositories", canAct: false, named: true },
  { id: "turn-many", title: "Many files", files: 1_204 },
  { id: "turn-loading", title: "Before it is known whose work it is", loading: true },
  { id: "turn-undone", title: "Undone", undo: UNDO_DONE },
  { id: "turn-undoing", title: "Undoing", undo: { ...UNDO_DONE, state: "pending", sha: null, settledAt: null } },
  { id: "turn-conflict", title: "Couldn't undo", undo: UNDO_CONFLICT },
];

const PASSED = { status: "completed", conclusion: "success", url: "https://github.com/acme/web/runs/2" } as const;
const FAILED_CHECK: Check = {
  name: "tests",
  status: "completed",
  conclusion: "failure",
  url: "https://github.com/acme/web/runs/1",
  completedAt: minutesAgo(2),
  summary: '× orders.test.ts › totals for 3 items\nexpected "19.99" · got "19.989999"',
};
const TASK_BRANCH: TaskBranch = {
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/ENG-12-csv-export",
  baseBranch: "main",
  pushedSha: "d".repeat(40),
  pushedAt: minutesAgo(4),
  pullRequest: { ...PULL, headSha: "d".repeat(40), mergedAt: null },
  commitsAhead: 3,
  checks: [{ name: "tests", ...PASSED }, { name: "lint", ...PASSED }],
  watch: ON,
};
const UNPUSHED: TaskBranch = { ...TASK_BRANCH, pushedAt: null, pushedSha: null, pullRequest: null, checks: null, watch: null, commitsAhead: null };
const FAILING: TaskBranch = { ...TASK_BRANCH, checks: [FAILED_CHECK, { name: "lint", ...PASSED }, { name: "build", ...PASSED }, { name: "types", ...PASSED }] };

const PUSH_ASKS = {
  id: "ap-1",
  runId: "run-1",
  tool: "git_push",
  title: "Push 3 commits to otterflo/ENG-12-csv-export",
  details: "Otterflo wants to push 3 commits to acme/web on GitHub.",
  input: {
    repo: "acme/web",
    branch: "otterflo/ENG-12-csv-export",
    commits: [
      { sha: "a".repeat(40), subject: "Add orders to CSV, with safe quoting" },
      { sha: "b".repeat(40), subject: "Add the Export button to Orders" },
      { sha: "c".repeat(40), subject: "Test names with commas" },
    ],
    commitCount: 3,
    files: ["src/export/csv.ts", "src/orders.ts", "tests/csv.test.ts"],
    fileCount: 3,
    forced: false,
    additions: 142,
    deletions: 8,
  },
  requestedFor: { userId: "u1", name: "Alex Morgan" },
  createdAt: minutesAgo(1),
  status: "pending",
  expiresAt: null,
  resolved: null,
} as unknown as RunApproval;
const ASKING = { approvals: [PUSH_ASKS], ended: false, status: "waiting_approval" } as unknown as RunView;
const RUN = { id: "run-1", agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" }, model: null, startedBy: { userId: "u1", name: "Alex Morgan" }, status: "finished" } as unknown as Run;
const codeLinks = () => ({ change: page("#the-change"), code: page("#its-lines") });

/** A task's code in each state: what is on it, who looks, and who works. */
const TASK_CODE: Array<{ id: string; title: string; branches: TaskBranch[]; asks?: boolean; me?: string; working?: string }> = [
  { id: "task-working", title: "Its agent works on it, nothing pushed", branches: [UNPUSHED], working: "Otterflo" },
  { id: "task-asks", title: "A push waits for you", branches: [UNPUSHED], asks: true, me: "u1", working: "Otterflo" },
  { id: "task-waits", title: "A push waits for somebody else", branches: [UNPUSHED], asks: true, me: "u2", working: "Otterflo" },
  { id: "task-pushed", title: "On GitHub, without a pull request", branches: [{ ...TASK_BRANCH, pullRequest: null, checks: null, watch: null }] },
  { id: "task-helper", title: "An agent another one started", branches: [{ ...UNPUSHED, baseBranch: "otterflo/ENG-9-exports" }] },
  { id: "task-open", title: "Open", branches: [TASK_BRANCH] },
  { id: "task-failing", title: "A check failed, and nobody watches it anymore", branches: [{ ...FAILING, watch: { on: false, stoppedReason: "no_progress", wakes: 10 } }] },
  { id: "task-draft", title: "A draft, its checks running", branches: [{ ...TASK_BRANCH, pullRequest: { ...TASK_BRANCH.pullRequest!, draft: true }, checks: [{ ...PASSED, name: "tests", status: "in_progress", conclusion: null }] }] },
  {
    id: "task-merged",
    title: "Two repositories, one merged, with a long title",
    branches: [
      { ...TASK_BRANCH, pullRequest: { ...TASK_BRANCH.pullRequest!, state: "merged", mergedAt: minutesAgo(1) } },
      { ...TASK_BRANCH, mountId: "m2", repo: "acme/api", path: "/Development/api", pullRequest: { ...TASK_BRANCH.pullRequest!, number: 77, title: "The export endpoint answers with every order of the last two years, also for customers with many of them" } },
    ],
  },
];

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** A strip whose switch flips, as the page's optimistic update does. */
function LiveStrip({ branches, canAct = true, opening }: { branches: ChatBranch[]; canAct?: boolean; opening?: string }) {
  const [rows, setRows] = useState(branches);
  return (
    <ChatBranches
      branches={rows}
      canAct={canAct}
      opening={opening ?? null}
      onOpen={() => undefined}
      hrefOf={() => "#"}
      onWatch={(mountId, on) => setRows((before) => withWatch(before, mountId, { on, stoppedReason: on ? null : "turned_off", wakes: 0 }) ?? before)}
    />
  );
}

/** A task's code whose watch changes from its menu, as the page's optimistic update does. */
function LiveTaskCode({ branches, ...rest }: { branches: TaskBranch[] } & Pick<CodeCardProps, "live" | "me" | "working">) {
  const [rows, setRows] = useState(branches);
  return (
    <CodeCard
      branches={rows}
      now={NOW}
      linksOf={codeLinks}
      watching={{ pending: null, onChange: (mountId, on) => setRows((before) => withWatch(before, mountId, { on, stoppedReason: on ? null : "turned_off", wakes: 0 }) ?? before) }}
      {...rest}
    />
  );
}

export function GithubGallery() {
  return (
    <div className="h-svh overflow-y-auto bg-background px-8 py-8">
      <div className="mx-auto flex max-w-[760px] flex-col gap-6">
        <h1 className="text-lg font-semibold">Code in chats and on tasks</h1>
        {STRIPS.map((one) => (
          <Section key={one.id} id={one.id} title={`A chat's branches: ${one.title}`}>
            <LiveStrip branches={one.branches} canAct={one.canAct} opening={one.opening} />
          </Section>
        ))}
        {TURNS.map((one) => (
          <Section key={one.id} id={one.id} title={`What a turn changed: ${one.title}`}>
            <div className="flex w-[452px] max-w-full flex-col gap-4">
              <TurnChangesCard
                repo={{ ...TURN_REPO, undo: one.undo ?? null, ...(one.files ? { stats: { files: one.files, additions: 48_214, deletions: 9_020 } } : {}) }}
                runId="run-1"
                turn={1}
                named={one.named}
                canAct={one.canAct ?? true}
                links={one.loading ? null : { change: page("#the-change"), lines: page("#its-lines") }}
              />
              <ChatBranches branches={[CHAT_BRANCH]} canAct={one.canAct ?? true} hrefOf={() => "#"} />
            </div>
          </Section>
        ))}
        {TASK_CODE.map((one) => (
          <Section key={one.id} id={one.id} title={`A task's code: ${one.title}`}>
            <LiveTaskCode branches={one.branches} live={one.asks ? ASKING : null} me={one.me ?? null} working={one.working ?? null} />
          </Section>
        ))}
        <Section id="task-activity" title="In a task's activity: a push that waits, one that was made, and a check that failed">
          <GitPushApprovalCard approval={PUSH_ASKS} run={RUN} workspaceId="ws-dev" branch={UNPUSHED} />
          <GitPushApprovalCard approval={{ ...PUSH_ASKS, input: { ...(PUSH_ASKS.input as object), inputTruncated: true } }} run={RUN} workspaceId="ws-dev" branch={TASK_BRANCH} />
          <PushedRow branch={TASK_BRANCH} by="Alex" now={NOW} link={page("#the-change")} />
          <CheckFailedCard branch={FAILING} check={FAILED_CHECK} run={RUN} workspaceId="ws-dev" taskId="ENG-12" now={NOW} />
        </Section>
        <RunGroupGallery />
      </div>
    </div>
  );
}
