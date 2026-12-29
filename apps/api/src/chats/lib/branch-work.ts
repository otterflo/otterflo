// A conversation's branch in a repo as it stands for one reader (contracts/git-changes.md, "What is
// stored"): the newest work on it that counts, the whole branch's lines as its last turn left them,
// and its pull request. What a chat is about (chat-work.ts) and Files Home's changed repos
// (files-home/lib/repo-changes.ts) both read it here, so they say the same. Framework-free: it
// takes the query function.
import type { PullRequestState } from '../../github/lib/github-types.js';
import { notInDeletedChat } from './deleted-chats.js';

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/** A branch's pull request, as the rows show it. */
export interface WorkPullRequest {
  number: number;
  title: string;
  state: PullRequestState;
  draft: boolean;
  url: string;
}

/** What the whole branch changes against its base. */
export interface BranchCounts {
  added: number;
  removed: number;
  files: number;
}

export interface BranchWork {
  /** The branch's row (`github_task_branches.id`). */
  id: string;
  chatId: string | null;
  taskId: string | null;
  branch: string;
  mountId: string;
  /** `owner/name`. */
  repo: string;
  /** The repo's own name, without its owner. */
  name: string;
  /** The repo's folder in the workspace. */
  path: string;
  nodeId: string | null;
  teamId: string;
  /** The reader can read the conversation. When not, only what reached GitHub counts here. */
  readable: boolean;
  /** The newest work on it, and the run that did it. Null before any. `reported`: its run said what it changed. */
  newest: { runId: string; at: Date; reported: boolean } | null;
  /** When the conversation last worked on it: its newest work, else when it was made. */
  workedAt: Date;
  /** Null when the last snapshot isn't the branch as it is now, or there is none. */
  counts: BranchCounts | null;
  pullRequest: WorkPullRequest | null;
}

interface BranchRow {
  id: string;
  chat_id: string | null;
  task_id: string | null;
  branch: string;
  mount_id: string;
  repo: string;
  path: string;
  node_id: string | null;
  team_id: string;
  readable: boolean;
  created_at: Date;
  turn_run_id: string | null;
  turn_at: Date | null;
  push_run_id: string | null;
  push_at: Date | null;
  additions: number | null;
  deletions: number | null;
  files: number | null;
  pr_number: number | null;
  pr_title: string | null;
  pr_state: PullRequestState | null;
  pr_draft: boolean;
  pr_url: string | null;
}

/** An undo in one of these took a turn's changes back, or is about to. `conflict` and `failed` left them in place. */
const TAKEN_BACK = `('pending', 'done', 'moot')`;

/** SQL that is true for a turn that counts: nobody undid it, and the reader can read its conversation or GitHub has it. */
const counted = (turn: string, readable: string) =>
  `(${readable} OR ${turn}."pushed_at" IS NOT NULL) AND NOT EXISTS (
    SELECT 1 FROM "git_turn_undos" u
    WHERE u."run_id" = ${turn}."run_id" AND u."turn" = ${turn}."turn" AND u."mount_id" = ${turn}."mount_id" AND u."state" IN ${TAKEN_BACK}
  )`;

/**
 * SQL that is true for a branch whose last push no turn stands for: its run reported none, as runs on
 * a person's Mac do. A push by a run that still works isn't one yet: its turn comes with it.
 */
export const pushWithoutTurn = (branch: string) =>
  `${branch}."pushed_at" IS NOT NULL AND ${branch}."last_run_id" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "git_turn_changes" g WHERE g."branch_id" = ${branch}."id" AND (g."run_id" = ${branch}."last_run_id" OR g."end_sha" = ${branch}."pushed_sha"))
   AND NOT EXISTS (SELECT 1 FROM "runs" a WHERE a."id" = ${branch}."last_run_id" AND a."finished_at" IS NULL AND a."created_at" <= ${branch}."pushed_at")`;

/** The repo's own name, without its owner: `acme/api` is `api`. */
export const repoName = (repo: string): string => repo.slice(repo.lastIndexOf('/') + 1);

export interface BranchQuery {
  workspaceId: string;
  /** The share roots the reader can open: a repo in any other folder is left out whole. */
  rootIds: readonly string[];
  /** The chats the reader can read, of those asked about. */
  readableChatIds: readonly string[];
  /** The branches of these chats, or these branches. */
  of: { chatIds: readonly string[] } | { branchIds: readonly string[] };
  /** Only branches with work after `at`, the newest `limit` of them. */
  newerThan?: { at: Date; limit: number };
}

/**
 * Branches in repos the reader can open, newest work first; never a deleted chat's or task's.
 *
 * Work is a turn that counts, at its end. For someone who can't read the conversation (a chat
 * nobody shared with them, or a task whose file is in a folder they can't open, as
 * TasksService.canSeeRuns has it) only a pushed turn counts, from when it reached GitHub. A push no
 * turn stands for is work too.
 */
export async function readBranchWork(query: Query, input: BranchQuery): Promise<BranchWork[]> {
  const byChat = 'chatIds' in input.of;
  const ids = 'chatIds' in input.of ? input.of.chatIds : input.of.branchIds;
  if (!ids.length || !input.rootIds.length) return [];
  const rows = (await query(
    `SELECT w.*, s."additions", s."deletions", jsonb_array_length(s."files") + COALESCE((s."more_files"->>'count')::int, 0) AS "files"
     FROM (
       SELECT b."id", b."chat_id", b."task_id", b."branch", b."mount_id", m."repo", '/' || t."name" || '/' || m."subpath" AS "path", m."node_id",
              t."id" AS "team_id", r."readable", b."created_at", n."run_id" AS "turn_run_id", n."turn", n."at" AS "turn_at",
              p."run_id" AS "push_run_id", p."at" AS "push_at", b."pr_number", b."pr_title", b."pr_state", b."pr_draft", b."pr_url"
       FROM "github_task_branches" b
       JOIN "repo_mounts" m ON m."id" = b."mount_id"
       JOIN "teams" t ON t."id" = m."team_id"
       CROSS JOIN LATERAL (
         SELECT b."chat_id" = ANY($3::uuid[]) AS "readable" WHERE b."chat_id" IS NOT NULL
         UNION ALL
         SELECT bool_or(i."root_id" = ANY($2::uuid[])) FROM "task_ids" i
         JOIN "task_index" o ON o."workspace_id" = i."workspace_id" AND o."task_id" = i."task_id" AND o."root_id" = i."root_id"
         WHERE i."workspace_id" = b."workspace_id" AND i."task_id" = upper(b."task_id") HAVING count(*) > 0
       ) r
       LEFT JOIN LATERAL (
         SELECT g."run_id", g."turn", CASE WHEN r."readable" THEN g."created_at" ELSE g."pushed_at" END AS "at"
         FROM "git_turn_changes" g WHERE g."branch_id" = b."id" AND ${counted('g', 'r."readable"')}
         ORDER BY g."created_at" DESC LIMIT 1
       ) n ON true
       LEFT JOIN LATERAL (
         SELECT b."last_run_id" AS "run_id", b."pushed_at" AS "at" WHERE ${pushWithoutTurn('b')}
       ) p ON true
       WHERE b."${byChat ? 'chat_id' : 'id'}" = ANY($4::uuid[]) AND b."workspace_id" = $1 AND t."root_id" = ANY($2::uuid[]) AND ${notInDeletedChat('b."chat_id"')}
         AND ($5::timestamptz IS NULL OR GREATEST(n."at", p."at") > $5)
       ORDER BY GREATEST(n."at", p."at") DESC NULLS LAST, b."id"
       LIMIT $6
     ) w
     LEFT JOIN (
       SELECT u."branch_id", max(u."created_at") AS "at" FROM "git_turn_undos" u WHERE u."workspace_id" = $1 AND u."state" IN ${TAKEN_BACK} GROUP BY u."branch_id"
     ) v ON v."branch_id" = w."id"
     LEFT JOIN "git_branch_snapshots" s ON s."branch_id" = w."id" AND s."run_id" = w."turn_run_id" AND s."turn" = w."turn"
       AND (v."at" IS NULL OR v."at" < s."updated_at") AND (w."push_at" IS NULL OR w."push_at" < s."updated_at")
     ORDER BY GREATEST(w."turn_at", w."push_at") DESC NULLS LAST, w."id"`,
    [input.workspaceId, [...input.rootIds], [...input.readableChatIds], [...ids], input.newerThan?.at ?? null, input.newerThan?.limit ?? null],
  )) as BranchRow[];
  return rows.map(toBranchWork);
}

function toBranchWork(row: BranchRow): BranchWork {
  const turn = row.turn_at && row.turn_run_id ? { runId: row.turn_run_id, at: new Date(row.turn_at), reported: true } : null;
  const push = row.push_at && row.push_run_id ? { runId: row.push_run_id, at: new Date(row.push_at), reported: false } : null;
  const newest = push && (!turn || push.at > turn.at) ? push : turn;
  return {
    id: row.id,
    chatId: row.chat_id,
    taskId: row.task_id,
    branch: row.branch,
    mountId: row.mount_id,
    repo: row.repo,
    name: repoName(row.repo),
    path: row.path,
    nodeId: row.node_id,
    teamId: row.team_id,
    readable: row.readable,
    newest,
    workedAt: newest?.at ?? new Date(row.created_at),
    counts: row.files === null ? null : { added: row.additions ?? 0, removed: row.deletions ?? 0, files: row.files },
    pullRequest:
      row.pr_number !== null && row.pr_state
        ? { number: row.pr_number, title: row.pr_title ?? '', state: row.pr_state, draft: row.pr_draft, url: row.pr_url ?? '' }
        : null,
  };
}

/** The commits of a branch's turns: how many, and the newest subjects. */
export interface BranchCommits {
  count: number;
  /** Newest first. */
  subjects: string[];
}

/** The turns whose commits are looked at for a subject, and how many of each. */
const SUBJECT_TURNS = 3;
const SUBJECTS_PER_TURN = 5;

/** The commits of the turns that count for the reader, by branch. */
export async function readBranchCommits(query: Query, branches: ReadonlyArray<Pick<BranchWork, 'id' | 'readable'>>): Promise<Map<string, BranchCommits>> {
  if (!branches.length) return new Map();
  const rows = (await query(
    `SELECT k."id",
            (SELECT COALESCE(sum(g."commit_count"), 0)::int FROM "git_turn_changes" g WHERE g."branch_id" = k."id" AND ${counted('g', 'k."readable"')}) AS "count",
            (SELECT jsonb_agg(x."subjects" ORDER BY x."created_at" DESC) FROM (
               SELECT g."created_at", jsonb_path_query_array(g."commits", '$[last - ${SUBJECTS_PER_TURN - 1} to last].subject') AS "subjects"
               FROM "git_turn_changes" g WHERE g."branch_id" = k."id" AND ${counted('g', 'k."readable"')}
               ORDER BY g."created_at" DESC LIMIT ${SUBJECT_TURNS}
             ) x) AS "subjects"
     FROM unnest($1::uuid[], $2::boolean[]) AS k("id", "readable")`,
    [branches.map((branch) => branch.id), branches.map((branch) => branch.readable)],
  )) as Array<{ id: string; count: number; subjects: unknown[][] | null }>;
  return new Map(
    rows.map((row) => {
      // A turn keeps its commits oldest first.
      const subjects = (row.subjects ?? []).flatMap((turn) => [...turn].reverse());
      return [row.id, { count: row.count, subjects: subjects.filter((subject): subject is string => typeof subject === 'string') }];
    }),
  );
}
