import type { PullApi } from "./api";
import type {
  DiffFile,
  MergeBox,
  PullAbility,
  PullAction,
  PullCheck,
  PullComment,
  PullCommit,
  PullFiles,
  PullPage,
  PullPerson,
  PullThreads,
  PullViewer,
  ReviewThread,
  TimelineItem,
} from "./types";

/*
 * Made-up pull requests for the dev gallery and the tests: acme/api #318 with lint failing, Sam's thread
 * and a draft on line 42 (`…_FAILING`), the same with all of it passed, approved by Dana and ready to merge
 * (`…_READY`), every state of merging, and routes that answer from memory.
 */

export const NOW = new Date("2026-12-17T15:00:00Z");
export const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

export const WHERE = { workspaceId: "ws_gallery", mountId: "4f0e2b6c-9a1d-4c3e-8b7a-0d5e6f7a8b9c", number: 318 } as const;
const HEAD = "3f2a1c9e5b7d4f6a8c0e2b4d6f8a0c2e4b6d8f0a";
const BASE = "9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c";

// People ------------------------------------------------------------------------------------------

export const ALEX: PullPerson = { login: "alexmorgan", name: "Alex Morgan", avatarUrl: null, kind: "person", otterflo: { userId: "u_alex", name: "Alex Morgan" }, agent: null };
export const SAM: PullPerson = { login: "samtaylor", name: "Sam Taylor", avatarUrl: null, kind: "person", otterflo: { userId: "u_sam", name: "Sam Taylor" }, agent: null };
export const DANA: PullPerson = { login: "danabrooks", name: "Dana Brooks", avatarUrl: null, kind: "person", otterflo: { userId: "u_dana", name: "Dana Brooks" }, agent: null };
/** Otterflo's agent for Alex, through the App. */
export const OTTERFLO_FOR_ALEX: PullPerson = {
  login: "otterflo[bot]",
  name: "Otterflo",
  avatarUrl: null,
  kind: "agent",
  otterflo: { userId: "u_alex", name: "Alex Morgan" },
  agent: { id: "otterflo", name: "Otterflo" },
};
/** Alex's comment through the App, without a GitHub account of their own. */
export const ALEX_VIA_OTTERFLO: PullPerson = { ...OTTERFLO_FOR_ALEX, kind: "via_otterflo", name: "Alex Morgan", agent: null };

// The viewer ----------------------------------------------------------------------------------------

const ACTIONS: PullAction[] = [
  "comment",
  "line_comment",
  "reply",
  "review_comment",
  "approve",
  "request_changes",
  "resolve",
  "mark_viewed",
  "request_reviewers",
  "edit",
  "close",
  "update_branch",
  "merge",
  "auto_merge",
  "rewrite",
  "fix",
];

const able = (actsAs: PullAbility["actsAs"]): PullAbility => ({ allowed: true, actsAs, reason: null });

/** Alex, signed in to GitHub as alexmorgan: everything as themselves. */
export const VIEWER_CONNECTED: PullViewer = {
  userId: "u_alex",
  name: "Alex Morgan",
  isAuthor: false,
  github: { available: true, connected: true, login: "alexmorgan", needsReconnect: false },
  can: Object.fromEntries(ACTIONS.map((action) => [action, able(action === "rewrite" || action === "fix" ? null : "person")])) as PullViewer["can"],
};

/** Alex without a GitHub account: comments through the App as "Alex Morgan via Otterflo"; approving needs the account. */
export const VIEWER_THROUGH_APP: PullViewer = {
  ...VIEWER_CONNECTED,
  github: { available: true, connected: false, login: null, needsReconnect: false },
  can: {
    ...(Object.fromEntries(ACTIONS.map((action) => [action, able(action === "rewrite" || action === "fix" ? null : "app")])) as PullViewer["can"]),
    approve: { allowed: false, actsAs: "none", reason: "Connect GitHub to approve as yourself" },
    request_changes: { allowed: false, actsAs: "none", reason: "Connect GitHub to request changes as yourself" },
  },
};

// Checks --------------------------------------------------------------------------------------------

const check = (overrides: Partial<PullCheck> & Pick<PullCheck, "id" | "name">): PullCheck => ({
  kind: "check_run",
  status: "completed",
  conclusion: "success",
  required: true,
  url: `https://github.com/acme/api/runs/${overrides.id}`,
  startedAt: minutesAgo(30),
  completedAt: minutesAgo(28),
  durationSeconds: 60,
  summary: null,
  annotations: null,
  logAvailable: false,
  ...overrides,
});

export const CHECKS_FAILING: PullCheck[] = [
  check({ id: "c_build", name: "build", durationSeconds: 72 }),
  check({ id: "c_test", name: "test", durationSeconds: 160 }),
  check({
    id: "c_lint",
    name: "lint",
    conclusion: "failure",
    durationSeconds: 31,
    annotations: "2 errors",
    summary: "src/middleware/rate-limit.ts: 2 problems (2 errors, 0 warnings). 'resetMs' is never reassigned. Use 'const' instead.",
    logAvailable: true,
  }),
];

export const CHECKS_READY: PullCheck[] = [check({ id: "c_build", name: "build", durationSeconds: 72 }), check({ id: "c_test", name: "test", durationSeconds: 160 }), check({ id: "c_lint", name: "lint", durationSeconds: 48 })];

// Files ---------------------------------------------------------------------------------------------

const context = (oldLine: number, newLine: number, text: string) => ({ kind: "context" as const, oldLine, newLine, text, noNewline: false });
const added = (newLine: number, text: string) => ({ kind: "add" as const, oldLine: null, newLine, text, noNewline: false });
const deleted = (oldLine: number, text: string) => ({ kind: "del" as const, oldLine, newLine: null, text, noNewline: false });

const file = (overrides: Partial<DiffFile> & Pick<DiffFile, "path">): DiffFile => ({
  oldPath: null,
  status: "modified",
  additions: 0,
  deletions: 0,
  binary: false,
  generated: false,
  omitted: null,
  oldSha: "a1".repeat(20),
  newSha: "b2".repeat(20),
  mode: null,
  hunks: [],
  ...overrides,
});

export const FILES: DiffFile[] = [
  file({
    path: "src/middleware/rate-limit.ts",
    additions: 5,
    deletions: 1,
    hunks: [
      {
        oldStart: 34,
        oldLines: 7,
        newStart: 34,
        newLines: 11,
        section: "export function rateLimit(opts) {",
        lines: [
          context(34, 34, "  return (req, res, next) => {"),
          context(35, 35, "    const bucket = store.hit(keyFor(req));"),
          context(36, 36, "    if (bucket.remaining > 0) return next();"),
          context(37, 37, ""),
          deleted(38, "    res.status(429).send('Too many requests');"),
          added(38, "    const resetMs = bucket.resetAt - Date.now();"),
          added(39, "    const retryAfter = Math.ceil(resetMs / 1000);"),
          added(40, "    res.setHeader('Retry-After', String(retryAfter));"),
          added(41, "    res.setHeader('RateLimit-Remaining', '0');"),
          added(42, "    return res.status(429).json({ error: 'Too many requests' });"),
          context(39, 43, "  };"),
          context(40, 44, "}"),
        ],
      },
    ],
  }),
  file({
    path: "src/middleware/__tests__/rate-limit.test.ts",
    status: "added",
    additions: 24,
    oldSha: null,
    hunks: [
      {
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 6,
        section: null,
        lines: [
          added(1, "import { rateLimit } from '../rate-limit';"),
          added(2, ""),
          added(3, "it.each([[400, '1'], [1000, '1'], [59600, '60']])('rounds %ims up to %s', (ms, header) => {"),
          added(4, "  const res = limited(ms);"),
          added(5, "  expect(res.headers['retry-after']).toBe(header);"),
          added(6, "});"),
        ],
      },
    ],
  }),
  file({
    path: "docs/errors.md",
    additions: 4,
    hunks: [
      {
        oldStart: 12,
        oldLines: 2,
        newStart: 12,
        newLines: 6,
        section: "## 429 Too many requests",
        lines: [
          context(12, 12, "## 429 Too many requests"),
          added(13, ""),
          added(14, "The answer carries `Retry-After`: whole seconds until the bucket refills,"),
          added(15, "rounded up. Clients should wait at least that long."),
          added(16, ""),
          context(13, 17, "## 500 Server error"),
        ],
      },
    ],
  }),
];

export const PULL_FILES: PullFiles = {
  baseSha: BASE,
  headSha: HEAD,
  source: "mirror",
  stats: { files: 3, additions: 33, deletions: 1 },
  files: FILES,
  moreFiles: null,
  viewed: { "docs/errors.md": { viewed: true, stale: false } },
};

// Threads ---------------------------------------------------------------------------------------------

const comment = (id: string, author: PullPerson, body: string, minutes: number): PullComment => ({
  id,
  nodeId: `PRRC_${id}`,
  author,
  body,
  createdAt: minutesAgo(minutes),
  updatedAt: minutesAgo(minutes),
  url: `https://github.com/acme/api/pull/318#discussion_r${id}`,
  review: null,
});

export const THREAD_LINE_39: ReviewThread = {
  id: "PRRT_39",
  anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 39 },
  isResolved: false,
  isOutdated: false,
  resolvedBy: null,
  comments: [
    comment("9001", SAM, "Should this round up? 0.4s would become 0.", 12),
    comment("9002", OTTERFLO_FOR_ALEX, "Good catch. It now rounds up, with a test. Fixed in `3f2a1c9`.", 4),
  ],
  viewerCanReply: true,
  viewerCanResolve: true,
};

export const THREAD_RESOLVED: ReviewThread = {
  id: "PRRT_6",
  anchor: { path: "src/middleware/__tests__/rate-limit.test.ts", side: "RIGHT", line: 3 },
  isResolved: true,
  isOutdated: false,
  resolvedBy: DANA,
  comments: [comment("9003", DANA, "Could this cover exactly one second too?", 30), comment("9004", OTTERFLO_FOR_ALEX, "Added 1000ms to the cases.", 25)],
  viewerCanReply: true,
  viewerCanResolve: true,
};

export const THREADS_FAILING: PullThreads = {
  threads: [THREAD_LINE_39, THREAD_RESOLVED],
  drafts: [{ id: "6b1f0c2e-7d3a-4e5b-9c8d-1a2b3c4d5e6f", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 42 }, commitId: HEAD, body: "", updatedAt: minutesAgo(0) }],
};

// The timeline ------------------------------------------------------------------------------------------

export const TIMELINE_READY: TimelineItem[] = [
  {
    kind: "pushed",
    at: minutesAgo(45),
    by: OTTERFLO_FOR_ALEX,
    detail: {
      commits: [
        { sha: "8c41d2e7a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4", subject: "Return Retry-After on rate-limited responses" },
        { sha: HEAD, subject: "Round Retry-After up and test it" },
      ],
    },
  },
  { kind: "commented", at: minutesAgo(20), by: SAM, detail: { commentId: "9100", excerpt: "Rounding looks right now. Thanks!" } },
  { kind: "checks", at: minutesAgo(18), by: null, detail: { state: "passed", names: ["build", "test", "lint"] } },
  { kind: "reviewed", at: minutesAgo(5), by: DANA, detail: { state: "APPROVED", excerpt: "" } },
];

export const COMMITS: PullCommit[] = [
  { sha: "8c41d2e7a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4", subject: "Return Retry-After on rate-limited responses", author: OTTERFLO_FOR_ALEX, date: minutesAgo(50) },
  { sha: HEAD, subject: "Round Retry-After up and test it", author: OTTERFLO_FOR_ALEX, date: minutesAgo(45) },
];

// The page ----------------------------------------------------------------------------------------------

export const BODY_READY = [
  "Rate-limited calls now tell clients when to come back. A 429 carries a Retry-After header in whole seconds, rounded up, so clients never retry too early.",
  "",
  "**Changes**",
  "",
  "- Set `Retry-After` from the bucket's reset time",
  "- Return a JSON error body instead of plain text",
  "- Document the header in docs/errors.md",
  "",
  "**Testing** New unit test covers 0.4s, 1s and 59.6s resets. All 212 tests pass.",
].join("\n");

const READY_LINES: MergeBox["lines"] = [
  { kind: "checks", ok: true, text: "All checks passed", detail: "build, test, lint" },
  { kind: "reviews", ok: true, text: "1 approval", detail: "Dana Brooks" },
  { kind: "base", ok: true, text: "No conflicts with main", detail: "Up to date" },
];

export const MERGE_READY: MergeBox = {
  state: "ready",
  title: "Ready to merge",
  message: null,
  lines: READY_LINES,
  methods: ["squash", "merge", "rebase"],
  autoMerge: { allowed: true, shown: false, enabled: null },
  behindBy: 0,
  baseCommits: [],
  conflicts: null,
  failedCheck: null,
  mergedBy: null,
  mergedWith: null,
};

const summary = (items: PullCheck[]) => ({
  total: items.length,
  passed: items.filter((one) => one.status === "completed" && one.conclusion === "success").length,
  failed: items.filter((one) => one.status === "completed" && one.conclusion === "failure").length,
  running: items.filter((one) => one.status !== "completed").length,
  items,
});

export const PAGE_READY: PullPage = {
  mountId: WHERE.mountId,
  repo: "acme/api",
  number: 318,
  url: "https://github.com/acme/api/pull/318",
  nodeId: "PR_kwDOAcme318",
  title: "Return Retry-After on rate-limited responses",
  body: BODY_READY,
  bodyBy: { source: "opened", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, at: minutesAgo(60) },
  state: "open",
  draft: false,
  locked: false,
  headBranch: "otterflo/ACME-142-retry-after",
  baseBranch: "main",
  headSha: HEAD,
  baseSha: BASE,
  fromFork: false,
  author: OTTERFLO_FOR_ALEX,
  madeBy: { agent: { id: "otterflo", name: "Otterflo" }, person: { userId: "u_alex", name: "Alex Morgan" } },
  createdAt: minutesAgo(60),
  updatedAt: minutesAgo(5),
  mergedAt: null,
  mergedBy: null,
  conversation: { taskId: "ACME-142", taskTitle: "Rate-limited calls should say when to retry", taskStatus: "in_review", chatId: null, chatTitle: null, personId: "u_alex" },
  counts: { files: 3, additions: 33, deletions: 1, commits: 2, checks: 3, threads: 2, unresolvedThreads: 1 },
  checks: summary(CHECKS_READY),
  reviewers: [
    { person: SAM, team: null, state: "commented", at: minutesAgo(20) },
    { person: DANA, team: null, state: "approved", at: minutesAgo(5) },
  ],
  reviewDecision: "approved",
  merge: MERGE_READY,
  viewer: VIEWER_CONNECTED,
  watch: { on: true, stoppedReason: null },
};

export const PAGE_FAILING: PullPage = {
  ...PAGE_READY,
  createdAt: minutesAgo(20),
  checks: summary(CHECKS_FAILING),
  reviewers: [
    { person: SAM, team: null, state: "commented", at: minutesAgo(12) },
    { person: DANA, team: null, state: "waiting", at: null },
  ],
  reviewDecision: "review_required",
  merge: {
    ...MERGE_READY,
    state: "checks_failed",
    title: "A required check failed: lint",
    failedCheck: "lint",
    lines: [
      { kind: "checks", ok: false, text: "1 of 3 checks failed", detail: "lint" },
      { kind: "reviews", ok: null, text: "Waiting for a review", detail: "Dana Brooks" },
      { kind: "base", ok: true, text: "No conflicts with main", detail: "Up to date" },
    ],
  },
};

/** Every state of merging, on the page that is ready. */
export const MERGE_STATES: Array<{ id: string; title: string; page: PullPage }> = (() => {
  const with_ = (merge: Partial<MergeBox>, page: Partial<PullPage> = {}): PullPage => ({ ...PAGE_READY, ...page, merge: { ...MERGE_READY, ...merge } });
  const pendingLines: MergeBox["lines"] = [
    { kind: "checks", ok: null, text: "1 check running", detail: "test" },
    { kind: "reviews", ok: true, text: "1 approval", detail: "Dana Brooks" },
    { kind: "base", ok: true, text: "No conflicts with main", detail: "Up to date" },
  ];
  return [
    { id: "ready", title: "Ready to merge", page: with_({}) },
    { id: "ready-unstable", title: "Ready, a check that isn't required failed", page: with_({ message: "1 check failed that isn't required" }) },
    { id: "ready-one-method", title: "Ready, the repo allows one method (a plain button)", page: with_({ methods: ["squash"] }) },
    { id: "checks-pending", title: "Checks running, Merge when checks pass", page: with_({ state: "checks_pending", title: "Checks running", lines: pendingLines, autoMerge: { allowed: true, shown: true, enabled: null } }) },
    {
      id: "auto-merge-on",
      title: "Auto-merge on",
      page: with_({ state: "checks_pending", title: "Checks running", lines: pendingLines, autoMerge: { allowed: true, shown: false, enabled: { method: "squash", by: ALEX, at: minutesAgo(2) } } }),
    },
    { id: "checks-failed", title: "A required check failed", page: PAGE_FAILING },
    {
      id: "review-required",
      title: "Waiting for an approval",
      page: with_(
        { state: "review_required", title: "Waiting for an approval", lines: [READY_LINES[0]!, { kind: "reviews", ok: null, text: "Waiting for a review", detail: "Dana Brooks" }, READY_LINES[2]!] },
        { reviewers: [{ person: DANA, team: null, state: "waiting", at: null }] },
      ),
    },
    {
      id: "changes-requested",
      title: "Changes requested",
      page: with_(
        { state: "review_required", title: "", lines: [READY_LINES[0]!, { kind: "reviews", ok: false, text: "Changes requested", detail: "Dana Brooks" }, READY_LINES[2]!] },
        { reviewers: [{ person: DANA, team: null, state: "changes_requested", at: minutesAgo(3) }] },
      ),
    },
    { id: "blocked", title: "Blocked by a rule", page: with_({ state: "blocked", title: "Can't merge yet", message: "GitHub blocks merging: one of acme/api's rules isn't met yet.", lines: [] }) },
    {
      id: "behind",
      title: "Behind main",
      page: with_({
        state: "behind",
        title: "This branch is 4 commits behind main",
        lines: [],
        behindBy: 4,
        baseCommits: [
          { sha: "a1", subject: "Bump the Node image" },
          { sha: "a2", subject: "Log slow queries" },
          { sha: "a3", subject: "Add the health route" },
          { sha: "a4", subject: "Fix the CORS headers" },
        ],
      }),
    },
    { id: "conflicts", title: "Conflicts", page: with_({ state: "conflicts", title: "Conflicts with main", lines: [], conflicts: { files: ["src/middleware/rate-limit.ts"], more: 0 } }) },
    { id: "draft", title: "Draft", page: with_({ state: "draft", title: "This pull request is a draft.", lines: [] }, { draft: true }) },
    { id: "unknown", title: "Checking", page: with_({ state: "unknown", title: "Checking whether it can merge…", lines: [] }) },
    { id: "merged", title: "Merged", page: with_({ state: "merged", title: "", lines: [], mergedBy: DANA, mergedWith: "squash" }, { state: "merged", mergedAt: minutesAgo(1), mergedBy: DANA }) },
    { id: "closed", title: "Closed", page: with_({ state: "closed", title: "Closed", lines: [] }, { state: "closed" }) },
  ];
})();

// Routes from memory ------------------------------------------------------------------------------

export interface FakeState {
  page: PullPage;
  files: PullFiles;
  threads: PullThreads;
  timeline: TimelineItem[];
  checks: PullCheck[];
  commits: PullCommit[];
}

const later = <T>(value: T, ms = 250): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

/** The routes, answered from `state` (changed as the API would), for the gallery. */
export function createFakePullApi(state: FakeState): PullApi {
  const people = [SAM, DANA, { ...ALEX, login: "jordanlee", name: "Jordan Lee", otterflo: null }];
  return {
    page: () => later(state.page),
    files: () => later(state.files),
    threads: () => later(state.threads),
    timeline: () => later({ items: state.timeline, nextCursor: null }),
    checks: () => later({ headSha: state.page.headSha, checks: state.checks }),
    checkLog: (_mount, _number, checkId) =>
      later({
        name: state.checks.find((one) => one.id === checkId)?.name ?? "lint",
        lines: ["> eslint src", "", "src/middleware/rate-limit.ts", "  38:11  error  'resetMs' is never reassigned. Use 'const' instead  prefer-const", "  40:5   error  Missing semicolon  semi", "", "✖ 2 problems (2 errors, 0 warnings)"],
        truncated: true,
        url: null,
      }),
    commits: () => later({ commits: state.commits, total: state.commits.length }),
    commit: (_mount, _number, sha) =>
      later({
        scope: "commit" as const,
        base: { ref: null, sha: `${sha}^` },
        head: { ref: null, sha },
        stats: { files: 1, additions: 5, deletions: 1 },
        files: [state.files.files[0]!],
        moreFiles: null,
        commit: { sha, subject: state.commits.find((one) => one.sha === sha)?.subject ?? "", body: null, author: "Otterflo", date: minutesAgo(45) },
      }),
    candidates: (_mount, _number, q) => later({ people: people.filter((person) => !q || `${person.login} ${person.name}`.toLowerCase().includes(q.toLowerCase())) }),
    comment: (_mount, _number, input) => {
      const made = comment(String(Date.now()), state.page.viewer.github.connected ? ALEX : ALEX_VIA_OTTERFLO, input.body, 0);
      if (input.anchor) {
        const thread: ReviewThread = { ...THREAD_LINE_39, id: `PRRT_${made.id}`, anchor: input.anchor, comments: [made] };
        state.threads = { ...state.threads, threads: [...state.threads.threads, thread] };
        return later({ comment: made, thread });
      }
      state.timeline = [...state.timeline, { kind: "commented", at: made.createdAt, by: made.author, detail: { commentId: made.id, excerpt: input.body.slice(0, 80) } }];
      return later({ comment: made, thread: null });
    },
    reply: (_mount, _number, threadId, input) => {
      const made = comment(String(Date.now()), state.page.viewer.github.connected ? ALEX : ALEX_VIA_OTTERFLO, input.body, 0);
      state.threads = { ...state.threads, threads: state.threads.threads.map((thread) => (thread.id === threadId ? { ...thread, comments: [...thread.comments, made] } : thread)) };
      return later({ comment: made });
    },
    resolve: (_mount, _number, threadId, input) => {
      state.threads = {
        ...state.threads,
        threads: state.threads.threads.map((thread) => (thread.id === threadId ? { ...thread, isResolved: input.resolved, resolvedBy: input.resolved ? ALEX : null } : thread)),
      };
      return later({ thread: state.threads.threads.find((thread) => thread.id === threadId)! });
    },
    saveDraft: (_mount, _number, draftId, input) => {
      const draft = { id: draftId, ...input, updatedAt: new Date().toISOString() };
      state.threads = { ...state.threads, drafts: [...state.threads.drafts.filter((one) => one.id !== draftId), draft] };
      return later(draft, 100);
    },
    deleteDraft: (_mount, _number, draftId) => {
      state.threads = { ...state.threads, drafts: state.threads.drafts.filter((one) => one.id !== draftId) };
      return later(undefined, 100);
    },
    review: (_mount, _number, input) => {
      const posted = state.threads.drafts.filter((draft) => draft.body.trim());
      state.threads = {
        threads: [...state.threads.threads, ...posted.map((draft) => ({ ...THREAD_LINE_39, id: `PRRT_${draft.id}`, anchor: draft.anchor, comments: [comment(draft.id, ALEX, draft.body, 0)] }))],
        drafts: [],
      };
      const reviewState = input.event === "APPROVE" ? "APPROVED" : input.event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED";
      state.timeline = [...state.timeline, { kind: "reviewed", at: new Date().toISOString(), by: ALEX, detail: { state: reviewState, excerpt: input.body } }];
      return later({ review: { id: "r1", state: reviewState, url: null } });
    },
    viewed: (_mount, _number, input) => {
      state.files = { ...state.files, viewed: { ...state.files.viewed, [input.path]: { viewed: input.viewed, stale: false } } };
      return later({ path: input.path, viewed: { viewed: input.viewed, stale: false } }, 100);
    },
    requestReviewers: (_mount, _number, input) => {
      const added = people.filter((person) => input.logins.includes(person.login) && !state.page.reviewers.some((one) => one.person.login === person.login));
      state.page = { ...state.page, reviewers: [...state.page.reviewers, ...added.map((person) => ({ person, team: null, state: "waiting" as const, at: null }))] };
      return later({ reviewers: state.page.reviewers });
    },
    removeReviewer: (_mount, _number, login) => {
      state.page = { ...state.page, reviewers: state.page.reviewers.filter((one) => one.person.login !== login) };
      return later({ reviewers: state.page.reviewers });
    },
    update: (_mount, _number, input) => {
      const merge: MergeBox | null = input.state === "closed" ? { ...state.page.merge, state: "closed", title: "Closed" } : input.state === "open" ? MERGE_READY : null;
      state.page = {
        ...state.page,
        ...(input.title ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body, bodyBy: { source: "person" as const, name: "Alex Morgan", agent: null, at: new Date().toISOString() } } : {}),
        ...(input.state ? { state: input.state } : {}),
        ...(merge ? { merge } : {}),
      };
      return later(state.page);
    },
    rewrite: (_mount, _number, input) =>
      later(
        {
          body: input.instruction?.toLowerCase().includes("short")
            ? "A 429 now carries Retry-After in whole seconds, rounded up.\n\n**Changes**\n\n- Set `Retry-After` from the bucket's reset time\n- Return a JSON error body"
            : `${BODY_READY.split("\n")[0]} Clients that honor the header stop hammering the API while their bucket refills.\n\n**Changes**\n\n- Set \`Retry-After\` from the bucket's reset time, rounded up\n- Return a JSON error body instead of plain text\n- Document the header in docs/errors.md\n\n**Testing**\n\n- New unit test covers 0.4s, 1s and 59.6s resets`,
          model: { provider: "anthropic", id: "fast" },
          usage: { inputTokens: 4200, outputTokens: 180, costCents: 1 },
        },
        900,
      ),
    merge: (_mount, _number, input) => {
      state.page = { ...state.page, state: "merged", mergedBy: ALEX, mergedAt: new Date().toISOString(), merge: { ...state.page.merge, state: "merged", title: "", mergedBy: ALEX, mergedWith: input.method } };
      state.timeline = [...state.timeline, { kind: "merged", at: new Date().toISOString(), by: ALEX, detail: { method: input.method } }];
      return later({ merged: true as const, sha: "f".repeat(40) });
    },
    autoMergeOn: (_mount, _number, input) => {
      const autoMerge = { allowed: true, shown: false, enabled: { method: input.method, by: ALEX, at: new Date().toISOString() } };
      state.page = { ...state.page, merge: { ...state.page.merge, autoMerge } };
      return later({ autoMerge });
    },
    autoMergeOff: () => {
      const autoMerge = { allowed: true, shown: state.page.merge.state === "checks_pending", enabled: null };
      state.page = { ...state.page, merge: { ...state.page.merge, autoMerge } };
      return later({ autoMerge });
    },
    updateBranch: () => {
      state.page = { ...state.page, merge: MERGE_READY };
      return later(undefined);
    },
    fix: () => later({ runId: "run_1", delivered: "new_run" as const, taskId: "ACME-142" }),
  };
}

/** A fresh copy of either page's state for one gallery frame. */
export function fakeState(page: PullPage, threads: PullThreads = { threads: [THREAD_LINE_39], drafts: [] }): FakeState {
  return structuredClone({ page, files: PULL_FILES, threads, timeline: TIMELINE_READY, checks: page.checks.items, commits: COMMITS });
}
