import type { Approval } from "@/features/chats/run-types";
import type { Helper, HelperRow, HiddenHelper, LeadHelpers } from "./types";

/*
 * Made-up leads and agents in every state, as the API would send them: for the tests and the
 * development gallery (`/dev/agents`). Acme's people and tasks only.
 */

export const ALEX = { userId: "u-alex", name: "Alex Morgan" };
export const SAM = { userId: "u-sam", name: "Sam Taylor" };

export const AT = "2026-12-06T10:00:00.000Z";

export function helper(overrides: Partial<Helper> & Pick<Helper, "helper">): Helper {
  const { helper: handle, ...rest } = overrides;
  return {
    helper: handle,
    task: { id: handle, title: "Pricing table component", path: `/Engineering/Tasks/${handle} Pricing table component.md`, team: "Engineering" },
    state: "working",
    run: { id: `run-${handle}`, status: "running", attempt: 1, startedAt: AT, finishedAt: null },
    agent: { id: "opencode", name: "OpenCode" },
    model: { provider: "anthropic", id: "claude-sonnet" },
    mode: "accept_edits",
    where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
    scope: { write: ["/Engineering/web/src/pricing"], shared: [] },
    combine: "lead_branch",
    slice: { maxCostCents: 120, maxMinutes: 15 },
    spent: { costCents: 41, minutes: 6 },
    progress: { steps: 14, lastStep: "Edit PricingTable.tsx", lastEventAt: AT },
    waitingFor: null,
    review: null,
    ...rest,
  };
}

const task = (id: string, title: string, team = "Engineering") => ({ id, title, path: `/${team}/Tasks/${id} ${title}.md`, team });

export const WORKING = helper({ helper: "DEV-13" });

export const NEEDS_YOU = helper({
  helper: "DEV-14",
  task: task("DEV-14", "Plan comparison copy"),
  state: "needs_person",
  agent: { id: "claude-code", name: "Claude Code" },
  run: { id: "run-DEV-14", status: "waiting_approval", attempt: 1, startedAt: AT, finishedAt: null },
  waitingFor: { kind: "approval", tool: "git_push" },
  spent: { costCents: 63, minutes: 9 },
  progress: { steps: 22, lastStep: "Push otterflo/DEV-14-plan-comparison-copy", lastEventAt: AT },
});

export const READY = helper({
  helper: "DEV-15",
  task: task("DEV-15", "Check prices against Stripe"),
  state: "finished",
  agent: { id: "otterflo", name: "Otterflo" },
  run: { id: "run-DEV-15", status: "finished", attempt: 1, startedAt: AT, finishedAt: AT },
  spent: { costCents: 36, minutes: 7 },
  progress: { steps: 9, lastStep: "Save prices.md", lastEventAt: AT },
  review: { files: 3, kept: 0, rewound: 0, lines: { added: 142, removed: 8 }, pullRequest: null },
});

export const PR_FAILING = helper({
  helper: "DEV-16",
  task: task("DEV-16", "Annual plan toggle"),
  state: "finished",
  combine: "pull_requests",
  run: { id: "run-DEV-16", status: "finished", attempt: 1, startedAt: AT, finishedAt: AT },
  review: { files: 2, kept: 0, rewound: 0, lines: { added: 64, removed: 12 }, pullRequest: { number: 482, state: "open", checks: "failing" } },
});

export const PENDING = helper({
  helper: "DEV-17",
  task: task("DEV-17", "FAQ under the table"),
  state: "pending",
  run: null,
  spent: null,
  progress: null,
  waitingFor: { kind: "slot" },
});

export const QUEUED = helper({
  helper: "DEV-18",
  task: task("DEV-18", "Screenshots for the changelog"),
  state: "queued",
  agent: { id: "claude-code", name: "Claude Code" },
  run: { id: "run-DEV-18", status: "queued", attempt: 1, startedAt: null, finishedAt: null },
  where: { where: "mac:m-1", name: "Alex's MacBook Pro", billing: { model: "plan", compute: "own" } },
  spent: null,
  progress: null,
  waitingFor: { kind: "place", name: "Alex's MacBook Pro" },
});

export const DONE = helper({
  helper: "DEV-19",
  task: task("DEV-19", "Currency formatting"),
  state: "finished",
  run: { id: "run-DEV-19", status: "finished", attempt: 1, startedAt: AT, finishedAt: AT },
  review: { files: 2, kept: 2, rewound: 0, lines: { added: 20, removed: 4 }, pullRequest: null },
});

export const FAILED = helper({
  helper: "DEV-20",
  task: task("DEV-20", "Old prices redirect"),
  state: "failed",
  run: { id: "run-DEV-20", status: "failed", attempt: 2, startedAt: AT, finishedAt: AT },
});

export const STOPPED = helper({
  helper: "DEV-21",
  task: task("DEV-21", "Enterprise contact form"),
  state: "stopped",
  run: { id: "run-DEV-21", status: "stopped", attempt: 1, startedAt: AT, finishedAt: AT },
});

export const MERGED = helper({
  helper: "DEV-22",
  task: task("DEV-22", "Plan badge colors"),
  state: "finished",
  combine: "pull_requests",
  run: { id: "run-DEV-22", status: "finished", attempt: 1, startedAt: AT, finishedAt: AT },
  review: { files: 1, kept: 0, rewound: 0, lines: { added: 6, removed: 2 }, pullRequest: { number: 479, state: "merged", checks: "passing" } },
});

export const HIDDEN: HiddenHelper = { hidden: true, team: "Sales", key: "hidden-9", state: "working" };

/** One row in each state, and one hidden from the reader. */
export const EVERY_STATE: HelperRow[] = [WORKING, NEEDS_YOU, READY, PR_FAILING, PENDING, QUEUED, DONE, FAILED, STOPPED, MERGED, HIDDEN];

/** Three agents, one ready, one needing the person, one working. */
export const THREE: HelperRow[] = [READY, NEEDS_YOU, WORKING];

export const LEAD_HELPERS: LeadHelpers = {
  swarm: { id: "swarm-1", left: { costCents: 360, minutes: 38 }, going: 2, pending: 0, total: 3, limits: { maxPerLead: 8, maxAtOnce: 4, maxDepth: 1 } },
  helpers: THREE,
};

/** The lead run, as `GET /v1/runs/:runId` would answer with its `swarm`. */
export const LEAD_RUN = {
  id: "run-lead",
  workspaceId: "ws-acme",
  kind: "task" as const,
  chatId: null,
  taskId: "DEV-12",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-sonnet" },
  startedBy: ALEX,
  status: "waiting_helpers",
  mode: "accept_edits" as const,
  budget: { maxCostCents: 500, maxMinutes: 60 },
  usage: { inputTokens: 1200, outputTokens: 800, costCents: 0 },
  swarm: {
    id: "swarm-1",
    counts: { pending: 0, queued: 0, working: 1, needsPerson: 1, finished: 1, failed: 0, stopped: 0 },
    reservedCents: 240,
    reservedMinutes: 30,
    spentCents: 140,
    spentMinutes: 22,
  },
  helpersWait: { since: AT, until: null, helpers: ["DEV-13", "DEV-14"] },
};

function approval(overrides: Partial<Approval> & Pick<Approval, "id" | "tool" | "title">): Approval {
  return {
    runId: "run-lead",
    details: "",
    input: {},
    requestedFor: ALEX,
    createdAt: AT,
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    ...overrides,
  };
}

/** A `start_helpers` card, with what the API read of the call. */
export const START_CARD = approval({
  id: "ap-start",
  tool: "start_helpers",
  title: "Start 3 subagents",
  input: {
    helpers: [
      { title: "Pricing table component", instructions: "Build the table.", agent: "opencode", scope: { write: ["/Engineering/web/src/pricing"] } },
      { title: "Plan comparison copy", instructions: "Write the copy.", agent: "claude-code" },
      { title: "Check prices against Stripe", instructions: "Compare prices.", agent: "otterflo" },
    ],
  },
  start: {
    helpers: [
      {
        title: "Pricing table component",
        agent: { id: "opencode", name: "OpenCode" },
        model: { provider: "anthropic", id: "claude-sonnet" },
        team: "Engineering",
        scope: { write: ["/Engineering/web/src/pricing"], shared: [] },
        slice: { maxCostCents: 120, maxMinutes: 15 },
        where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
      },
      {
        title: "Plan comparison copy",
        agent: { id: "claude-code", name: "Claude Code" },
        team: "Engineering",
        scope: { write: ["/Engineering/web/src/pricing/copy"], shared: ["/Engineering/web/src/pricing/plans.json"] },
        slice: { maxCostCents: 90, maxMinutes: 15 },
        where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
      },
      {
        title: "Check prices against Stripe",
        agent: { id: "otterflo", name: "Otterflo" },
        team: "Engineering",
        scope: { write: ["/Engineering/Pricing/checks"], shared: [] },
        slice: { maxCostCents: 90, maxMinutes: 15 },
        where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
      },
    ],
    pool: { maxCostCents: 500, maxMinutes: 60 },
    privateContext: null,
    plan: null,
  },
  estimate: {
    helpers: 3,
    maxCostCents: 300,
    maxMinutes: 45,
    sandboxMinutes: 45,
    places: [{ where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, helpers: 3 }],
    plan: null,
    includedMinutesLeft: 540,
  },
});

/** A chat lead's start that always asks: the chat used what some of Sales can't open, on the person's plan. */
export const START_CARD_PRIVATE = approval({
  id: "ap-start-private",
  tool: "start_helpers",
  title: "Start 2 subagents",
  input: { helpers: [{ title: "Renewal emails", instructions: "Draft them.", team: "Sales" }, { title: "Pipeline summary", instructions: "Sum it up.", team: "Sales" }] },
  start: {
    helpers: [
      { title: "Renewal emails", agent: { id: "claude-code", name: "Claude Code" }, team: "Sales", slice: { maxMinutes: 20 }, where: { where: "mac:m-1", name: "Alex's MacBook Pro", billing: { model: "plan", compute: "own" } } },
      { title: "Pipeline summary", agent: { id: "claude-code", name: "Claude Code" }, team: "Sales", slice: { maxMinutes: 20 }, where: { where: "mac:m-1", name: "Alex's MacBook Pro", billing: { model: "plan", compute: "own" } } },
    ],
    pool: { maxCostCents: 0, maxMinutes: 60 },
    privateContext: { used: ["/Finance", "sam@acme.example"], team: "Sales" },
    plan: { name: "Claude plan", sessionsAtOnce: 3 },
    notes: ["No repo checkout on Alex's MacBook Pro."],
  },
  estimate: {
    helpers: 2,
    maxCostCents: 0,
    maxMinutes: 40,
    sandboxMinutes: 0,
    places: [{ where: "mac:m-1", name: "Alex's MacBook Pro", billing: { model: "plan", compute: "own" }, helpers: 2 }],
    plan: { name: "Claude plan", sessionsAtOnce: 3 },
    includedMinutesLeft: null,
  },
});

/** A decision card: the agent asks with buttons. */
export const ASK_PERSON = approval({
  id: "ap-ask",
  tool: "ask_person",
  title: "Which headline goes on the pricing page?",
  input: {
    id: "headline",
    title: "Which headline goes on the pricing page?",
    summary: "Both fit the hero. The first tested better with the sales team.",
    options: [{ label: "Simple pricing for every team", primary: true }, { label: "Pay for what your team uses" }],
    other: true,
    images: [{ path: "/Marketing/Spring launch/hero-a.png", alt: "Headline A on the hero" }],
  },
});

/** A merge card, its pull request read by the API. */
export const ASK_TO_MERGE = approval({
  id: "ap-merge",
  tool: "ask_to_merge",
  title: "Merge #482",
  input: { repo: "acme/web", mountId: "mount-web", number: 482, headSha: "9f2c1ab", summary: "The annual toggle, with its tests." },
  pullRequest: {
    title: "Annual plan toggle",
    url: "https://github.com/acme/web/pull/482",
    state: "open",
    checks: "passing",
    files: 6,
    lines: { added: 214, removed: 31 },
    blocked: null,
    headBranch: "otterflo/DEV-12-annual-plan-toggle",
    baseBranch: "main",
    author: "otterflo[bot]",
    fromFork: false,
  },
});

export const ASK_TO_MERGE_BLOCKED = approval({
  id: "ap-merge-blocked",
  tool: "ask_to_merge",
  title: "Merge #483",
  input: { repo: "acme/web", number: 483, headSha: "71d0e2c" },
  pullRequest: { title: "Plan badge colors", url: null, state: "open", checks: "failing", files: 2, lines: { added: 8, removed: 3 }, blocked: "A required check failed: test (web)." },
});

/** Cards a lead's subagents ask, as the Inbox lists them: two pushes and a merge for one lead. */
const LEAD = { runId: "run-lead", connectionId: null, agent: { id: "claude-code", name: "Claude Code" }, kind: "task", chatId: null, taskId: "DEV-12", title: "Rebuild the pricing page" };

export const INBOX_CARDS: Approval[] = [
  approval({ id: "ap-push-1", runId: "run-DEV-14", tool: "git_push", title: "Push 2 commits to otterflo/DEV-14-plan-comparison-copy", createdAt: "2026-12-06T10:01:00.000Z", lead: LEAD, run: { kind: "task", chatId: null, taskId: "DEV-14", agent: { id: "claude-code", name: "Claude Code" } } }),
  approval({ id: "ap-push-2", runId: "run-DEV-13", tool: "git_push", title: "Push 3 commits to otterflo/DEV-13-pricing-table-component", createdAt: "2026-12-06T10:03:00.000Z", lead: LEAD, run: { kind: "task", chatId: null, taskId: "DEV-13", agent: { id: "opencode", name: "OpenCode" } } }),
  { ...ASK_TO_MERGE, runId: "run-DEV-16", createdAt: "2026-12-06T10:04:00.000Z", lead: LEAD, run: { kind: "task", chatId: null, taskId: "DEV-16", agent: { id: "opencode", name: "OpenCode" } } },
  approval({ id: "ap-write", runId: "run-other", tool: "write_file", title: "Save plan.md", createdAt: "2026-12-06T09:58:00.000Z", run: { kind: "chat", chatId: "chat-9", taskId: null, agent: { id: "otterflo", name: "Otterflo" } } }),
];

/** `GET /v1/workspaces/:id/in-flight`, as the API would answer. */
export const IN_FLIGHT = {
  cards: [INBOX_CARDS[3], INBOX_CARDS[0], ASK_PERSON],
  leads: [
    {
      swarm: { id: "swarm-1" },
      lead: { ...LEAD_RUN, title: "Rebuild the pricing page" },
      helpers: THREE,
    },
  ],
  pullRequests: [
    { repo: "acme/web", mountId: "mount-web", number: 482, title: "Annual plan toggle", url: "https://github.com/acme/web/pull/482", checks: "failing", watch: { on: true }, from: { kind: "task", id: "DEV-16", title: "Annual plan toggle" } },
    { repo: "acme/web", number: 480, title: "Pricing page copy", url: null, checks: "passing", watch: false, from: { kind: "chat", id: "chat-3", title: "Spring launch pricing" } },
  ],
  runs: [
    { id: "run-a", kind: "task", title: "Pricing table component", target: { taskId: "DEV-13" }, status: "running", waiting: null, currentStep: "Edit PricingTable.tsx", place: { kind: "cloud", name: "Otterflo cloud" }, startedAt: AT, costUsd: 0.41, agent: { id: "opencode", name: "OpenCode" }, startedBy: ALEX, canStop: true },
    { id: "run-b", kind: "task", title: "Plan comparison copy", target: { taskId: "DEV-14" }, status: "waiting_approval", waiting: { kind: "approval", label: "Push 2 commits" }, currentStep: null, place: { kind: "cloud", name: "Otterflo cloud" }, startedAt: AT, costUsd: 0.63, agent: { id: "claude-code", name: "Claude Code" }, startedBy: ALEX, canStop: true },
    { id: "run-c", kind: "chat", title: "Summarize Q4 pipeline", target: { chatId: "chat-1" }, status: "running", waiting: null, currentStep: "Read pipeline.csv", place: { kind: "mac", name: "Alex's MacBook Pro" }, startedAt: AT, costUsd: null, agent: { id: "claude-code", name: "Claude Code" }, startedBy: ALEX, canStop: true },
  ],
};
