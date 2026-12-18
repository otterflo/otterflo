import { parsePatch, statsOf, summarize, type DiffFile } from "@otterflo/diff";
import type { ChatBranch, TaskBranch } from "../types";
import type { BranchCommit, ChangeSet, TurnInfo, TurnRepoChanges, TurnUndo } from "./types";

/*
 * Made-up changes for the dev gallery (`/dev/github`) and the tests: boards G1 and G2's rate
 * limiter, on acme/api. Never real data.
 */

const sha = (char: string) => char.repeat(40);

const RATE_LIMIT_HEAD = `diff --git a/src/middleware/rate-limit.ts b/src/middleware/rate-limit.ts
index ${sha("1")}..${sha("2")} 100644
--- a/src/middleware/rate-limit.ts
+++ b/src/middleware/rate-limit.ts
@@ -1,3 +1,3 @@
 import type { Request, Response, NextFunction } from 'express';
-import { store, keyFor } from './store';
+import { store, keyFor, windowMs } from './store';

`;

const RATE_LIMIT_TURN = `@@ -16,9 +16,11 @@ async function limit(req, res, next) {
   const key = keyFor(req);
   const { allowed, resetMs } = await store.hit(key, windowMs);

   if (!allowed) {
-    return res.status(429).send('Too many requests');
+    const retryAfter = Math.ceil(resetMs / 1000);
+    res.setHeader('Retry-After', String(retryAfter));
+    return res.status(429).json({ error: 'Too many requests' });
   }

   next();
 }
@@ -38,5 +40,10 @@ export const defaults = {
   windowMs: 60_000,
   max: 120,
-  headers: false,
+  headers: true,
+  // Retry-After is whole seconds, never below 1.
+  minRetryAfter: 1,
 };

+export function retryAfterSeconds(resetMs: number) {
+  return Math.max(1, Math.ceil(resetMs / 1000));
+}
`;

const SPEC = `diff --git a/src/middleware/__tests__/rate-limit.spec.ts b/src/middleware/__tests__/rate-limit.spec.ts
new file mode 100644
index ${sha("0")}..${sha("3")}
--- /dev/null
+++ b/src/middleware/__tests__/rate-limit.spec.ts
@@ -0,0 +1,21 @@
+import request from 'supertest';
+import { buildApp } from '../../app';
+
+describe('rate limit', () => {
+  it('sends Retry-After when a request is blocked', async () => {
+    const app = buildApp({ limit: { max: 1, windowMs: 2000 } });
+    await request(app).get('/v1/ping');
+    const res = await request(app).get('/v1/ping');
+
+    expect(res.status).toBe(429);
+    expect(res.headers['retry-after']).toBe('2');
+  });
+
+  it('rounds part of a second up', async () => {
+    const app = buildApp({ limit: { max: 1, windowMs: 1500 } });
+    await request(app).get('/v1/ping');
+    const res = await request(app).get('/v1/ping');
+
+    expect(res.headers['retry-after']).toBe('2');
+  });
+});
`;

const CHANGELOG = `diff --git a/CHANGELOG.md b/CHANGELOG.md
index ${sha("4")}..${sha("5")} 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -1,5 +1,5 @@
 # Changelog

-## Unreleased
+## 2.4.0

-- Faster key lookups.
+- 429 responses say when to try again (Retry-After).
`;

const DOCS = `diff --git a/docs/rate-limits.md b/docs/rate-limits.md
index ${sha("6")}..${sha("7")} 100644
--- a/docs/rate-limits.md
+++ b/docs/rate-limits.md
@@ -4,5 +4,12 @@ Every key gets 120 requests a minute.

 ## When you go over

-You get a 429 and nothing else.
-Wait a minute and try again.
+You get a 429 with a Retry-After header: the whole seconds until
+your next request goes through, never below 1.
+
+\`\`\`http
+HTTP/1.1 429 Too Many Requests
+Retry-After: 2
+\`\`\`
+
+Clients should wait that long, then try again.
`;

const LOCK: DiffFile = {
  path: "pnpm-lock.yaml",
  oldPath: null,
  status: "modified",
  additions: 1_164,
  deletions: 40,
  binary: false,
  generated: true,
  omitted: "lock",
  oldSha: sha("8"),
  newSha: sha("9"),
  mode: null,
  hunks: [],
};

const LOGO: DiffFile = { ...LOCK, path: "public/logo.png", additions: 0, deletions: 0, binary: true, generated: false, omitted: "binary" };

/** This turn's files (G1): the middleware's new hunks, the new test, the changelog. */
export const TURN_FILES: DiffFile[] = [
  ...parsePatch(`diff --git a/src/middleware/rate-limit.ts b/src/middleware/rate-limit.ts\nindex ${sha("a")}..${sha("2")} 100644\n--- a/src/middleware/rate-limit.ts\n+++ b/src/middleware/rate-limit.ts\n${RATE_LIMIT_TURN}`),
  ...parsePatch(SPEC),
  ...parsePatch(CHANGELOG),
];

/** The whole branch's files (G2): the turn's, the import fix, the docs, a lock file and a picture. */
export const BRANCH_FILES: DiffFile[] = [
  ...parsePatch(DOCS),
  ...parsePatch(RATE_LIMIT_HEAD + RATE_LIMIT_TURN),
  ...parsePatch(SPEC),
  ...parsePatch(CHANGELOG),
  LOCK,
  LOGO,
];

const NOW = Date.parse("2026-12-17T10:30:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

export const ALEX = { userId: "u-alex", name: "Alex Morgan" };
export const SAM = { userId: "u-sam", name: "Sam Taylor" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

export const TURN_INFO: TurnInfo = {
  runId: "run-1",
  turn: 1,
  at: ago(4),
  agent: OTTERFLO,
  person: ALEX,
  title: "Add a Retry-After header when the rate limiter blocks a request, and cover it with a test.",
  startSha: sha("a"),
  endSha: sha("b"),
  pushed: true,
  commits: [
    { sha: `a3f9c21${"0".repeat(33)}`, subject: "Add Retry-After to 429s" },
    { sha: `7d1e04b${"0".repeat(33)}`, subject: "Test Retry-After on 429s" },
  ],
  commitCount: 2,
  undo: null,
  canUndo: { allowed: true, mode: "revert", reason: null },
};

const turnStats = statsOf(TURN_FILES);
const branchStats = statsOf(BRANCH_FILES);

export const TURN_SET: ChangeSet = {
  scope: "turn",
  mountId: "m-api",
  repo: "acme/api",
  path: "/Engineering/api",
  branch: "otterflo/chat-rate-limit",
  baseBranch: "main",
  base: { ref: TURN_INFO.startSha, sha: TURN_INFO.startSha },
  head: { ref: TURN_INFO.endSha, sha: TURN_INFO.endSha },
  pushed: true,
  source: "turn",
  stats: turnStats,
  files: TURN_FILES,
  moreFiles: { count: 0, additions: 0, deletions: 0 },
  turn: TURN_INFO,
  commit: null,
  viewer: { viewed: {}, newToYou: [], seenSha: null },
};

export const BRANCH_SET: ChangeSet = {
  ...TURN_SET,
  scope: "branch",
  branch: "otterflo/ACME-142-retry-after",
  source: "mirror",
  base: { ref: "main", sha: sha("e") },
  head: { ref: "otterflo/ACME-142-retry-after", sha: sha("f") },
  stats: branchStats,
  files: BRANCH_FILES,
  turn: null,
  viewer: {
    viewed: { "src/middleware/__tests__/rate-limit.spec.ts": { viewed: true, stale: false }, "CHANGELOG.md": { viewed: true, stale: true } },
    newToYou: ["docs/rate-limits.md", "CHANGELOG.md"],
    seenSha: sha("c"),
  },
};

export const COMMITS: BranchCommit[] = [
  { sha: `e52b8aa${"0".repeat(33)}`, subject: "Document Retry-After", author: { name: SAM.name, agent: null }, date: ago(25), pushed: true, turn: null, newToYou: true },
  { sha: TURN_INFO.commits[1]!.sha, subject: "Test Retry-After on 429s", author: { name: ALEX.name, agent: OTTERFLO }, date: ago(120), pushed: true, turn: { runId: "run-1", turn: 1 }, newToYou: false },
  { sha: TURN_INFO.commits[0]!.sha, subject: "Add Retry-After to 429s", author: { name: ALEX.name, agent: OTTERFLO }, date: ago(125), pushed: true, turn: { runId: "run-1", turn: 1 }, newToYou: false },
];

export const UNDO_DONE: TurnUndo = {
  id: "undo-1",
  mode: "revert",
  state: "done",
  sha: `9c1d2e4${"0".repeat(33)}`,
  conflictFiles: [],
  message: null,
  by: ALEX,
  at: ago(2),
  settledAt: ago(1),
};

export const UNDO_CONFLICT: TurnUndo = { ...UNDO_DONE, id: "undo-2", state: "conflict", sha: null, conflictFiles: ["src/middleware/rate-limit.ts"], settledAt: ago(1) };

/** The turn's repo as `GET /v1/runs/:runId/changes` lists it. */
export const TURN_REPO: TurnRepoChanges = {
  mountId: TURN_SET.mountId,
  repo: TURN_SET.repo,
  path: TURN_SET.path,
  branch: TURN_SET.branch,
  baseBranch: "main",
  stats: turnStats,
  files: TURN_FILES.map(summarize),
  moreFiles: { count: 0, additions: 0, deletions: 0 },
  commitCount: 2,
  pushed: true,
  undo: null,
  canUndo: TURN_INFO.canUndo,
};

/** A chat's branch for G1's strip: pushed, two commits ahead, checks running. */
export const CHAT_BRANCH: ChatBranch = {
  mountId: TURN_SET.mountId,
  repo: TURN_SET.repo,
  path: TURN_SET.path,
  branch: TURN_SET.branch,
  baseBranch: "main",
  ahead: 2,
  behind: 0,
  pushedSha: TURN_INFO.endSha,
  pushedAt: ago(3),
  pullRequest: null,
  watch: { on: false, stoppedReason: null, wakes: 0 },
  headChecks: "pending",
  waitingPush: false,
};

/** A task's branch for G2's row: pull request #318 open, two checks passed and one failed. */
export const TASK_BRANCH: TaskBranch = {
  mountId: TURN_SET.mountId,
  repo: TURN_SET.repo,
  path: TURN_SET.path,
  branch: "otterflo/ACME-142-retry-after",
  baseBranch: "main",
  pushedSha: sha("f"),
  pushedAt: ago(25),
  pullRequest: { number: 318, url: "https://github.com/acme/api/pull/318", title: "Return Retry-After on rate-limited responses", state: "open", draft: false, headSha: sha("f"), mergedAt: null },
  commitsAhead: 3,
  checks: [
    { name: "build", status: "completed", conclusion: "success", url: null },
    { name: "test", status: "completed", conclusion: "success", url: null },
    { name: "lint", status: "completed", conclusion: "failure", url: null },
  ],
  watch: { on: true, stoppedReason: null, wakes: 0 },
};

/** The rate limiter's whole text at the branch's head, for "Show N more lines". */
export function rateLimitLine(line: number): string {
  return line <= 0 ? "" : `  // line ${line} of the middleware`;
}
