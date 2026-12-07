// The alpha's scoreboard for the people who run the deployment (contracts/product-api.md, "Scoreboard (server
// admins)"): counts and timings from the API's own tables, never customer content: no names of files, chats or runs,
// no messages, no errors' text (failed runs leave here as a reason, runs/lib/failure-reasons.ts). Framework-free: it
// runs on any query function.
import { FAILURE_REASONS, type FailureReason, failureReason } from '../../runs/lib/failure-reasons.js';

export type Query = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

export const SCOREBOARD_DAYS = { min: 7, max: 90, default: 30 } as const;
export const ONBOARDING_STEPS = ['signed_up', 'company', 'teams', 'people', 'tools', 'finished', 'first_answer'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export const CAPS = ['run_spending_limit', 'run_time_limit', 'spend_budget', 'budget_reached', 'included_month', 'included_day', 'sandbox_time', 'routine_skips'] as const;
export type Cap = (typeof CAPS)[number];
/** Workspaces listed in `weeklyActive`, busiest first. */
export const WEEKLY_ACTIVE_LIMIT = 100;
const WEEKS = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface Scoreboard {
  generatedAt: string;
  days: number;
  since: string;
  signups: { total: number; byDay: Array<{ day: string; count: number }> };
  onboarding: Array<{ step: OnboardingStep; people: number }>;
  firstAnswer: { people: number; answered: number; medianSeconds: number | null; p75Seconds: number | null; p90Seconds: number | null };
  weeklyActive: {
    weeks: string[];
    workspaces: Array<{ id: string; name: string; slug: string; createdAt: string; members: number; active: number[] }>;
    more: number;
  };
  failedRuns: { ended: number; failed: number; byReason: Array<{ reason: FailureReason; count: number }> };
  caps: Array<{ cap: Cap; count: number }>;
}

export interface ScoreboardSettings {
  now: Date;
  days: number;
  /** The included allowance a workspace has a month, in cents; 0 without included models. */
  includedMonthlyCents: number;
  /** The deployment's included cap a day, in cents; 0 without included models. */
  includedDailyCents: number;
}

/** Midnight UTC at the start of the window's first day: `days` UTC days, today the last. */
export function windowStart(now: Date, days: number): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/** Every UTC day from `since` to `now`'s, oldest first, with the counts given (zero for the rest). */
export function fillDays(since: Date, now: Date, counts: ReadonlyMap<string, number>): Array<{ day: string; count: number }> {
  const days: Array<{ day: string; count: number }> = [];
  for (let at = since.getTime(); at <= now.getTime(); at += DAY_MS) {
    const day = new Date(at).toISOString().slice(0, 10);
    days.push({ day, count: counts.get(day) ?? 0 });
  }
  return days;
}

const int = (value: unknown) => (typeof value === 'number' ? value : Number(value ?? 0)) || 0;
const seconds = (value: unknown) => (value === null || value === undefined ? null : Math.round(Number(value)));
const iso = (value: unknown) => new Date(value as string | Date).toISOString();

export async function scoreboard(query: Query, settings: ScoreboardSettings): Promise<Scoreboard> {
  const { now, days } = settings;
  const since = windowStart(now, days);
  const weekStarts = Array.from({ length: WEEKS }, (_, week) => new Date(now.getTime() - (week + 1) * WEEK_MS));
  return {
    generatedAt: now.toISOString(),
    days,
    since: since.toISOString(),
    signups: await signups(query, since, now),
    onboarding: await onboarding(query, since),
    firstAnswer: await firstAnswer(query, since),
    weeklyActive: { weeks: weekStarts.map((start) => start.toISOString()), ...(await weeklyActive(query, now)) },
    failedRuns: await failedRuns(query, since),
    caps: await caps(query, since, now, settings),
  };
}

async function signups(query: Query, since: Date, now: Date): Promise<Scoreboard['signups']> {
  const rows = await query(
    `SELECT to_char(("created_at" AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS "day", count(*)::int AS "count"
     FROM "users" WHERE "created_at" >= $1 AND "created_at" <= $2 GROUP BY 1`,
    [since, now],
  );
  const counts = new Map(rows.map((row) => [String(row.day), int(row.count)]));
  const byDay = fillDays(since, now, counts);
  return { total: byDay.reduce((sum, day) => sum + day.count, 0), byDay };
}

/**
 * The people who signed up in the window (`cohort`), each with their first useful answer (`firsts.first_at`, null
 * without one): the first run they started that finished (a chat, a task, onboarding's first result, a routine's run),
 * their first Search answer that finished, or onboarding's own first answer, whichever came first. One definition and
 * one population for the funnel's `first_answer` step and for `firstAnswer`, so the two always agree.
 */
export const FIRST_ANSWERS = `cohort AS (SELECT "id", "created_at" FROM "users" WHERE "created_at" >= $1),
     firsts AS (
       SELECT cohort."id", cohort."created_at", LEAST(
         (SELECT min(r."finished_at") FROM "runs" r WHERE r."started_by" = cohort."id" AND r."status" = 'finished'),
         (SELECT min(COALESCE(a."settled_at", a."created_at")) FROM "search_answers" a WHERE a."user_id" = cohort."id" AND a."status" = 'finished'),
         (SELECT min(o."first_answer_at") FROM "workspace_onboarding" o WHERE o."started_by" = cohort."id")
       ) AS "first_at"
       FROM cohort
     )`;

/** Of the people who signed up in the window, how many reached each step, each counted once at their furthest. */
async function onboarding(query: Query, since: Date): Promise<Scoreboard['onboarding']> {
  const [row = {}] = await query(
    `WITH ${FIRST_ANSWERS},
     reached AS (
       SELECT o."started_by",
         bool_or(o."steps"->>'company' = 'done' OR o."finished_at" IS NOT NULL) AS "teams",
         bool_or(o."steps"->>'teams' IN ('done', 'skipped') OR o."finished_at" IS NOT NULL) AS "people",
         bool_or(o."steps"->>'people' IN ('done', 'skipped') OR o."finished_at" IS NOT NULL) AS "tools",
         bool_or(o."finished_at" IS NOT NULL) AS "finished"
       FROM "workspace_onboarding" o JOIN cohort ON cohort."id" = o."started_by"
       GROUP BY o."started_by"
     )
     SELECT (SELECT count(*) FROM cohort)::int AS "signed_up", count(*)::int AS "company",
       count(*) FILTER (WHERE "teams")::int AS "teams", count(*) FILTER (WHERE "people")::int AS "people",
       count(*) FILTER (WHERE "tools")::int AS "tools", count(*) FILTER (WHERE "finished")::int AS "finished",
       (SELECT count("first_at") FROM firsts)::int AS "first_answer"
     FROM reached`,
    [since],
  );
  return ONBOARDING_STEPS.map((step) => ({ step, people: int(row[step]) }));
}

/** Time from sign-up to the first useful answer (`FIRST_ANSWERS`), for the same people as the funnel. */
async function firstAnswer(query: Query, since: Date): Promise<Scoreboard['firstAnswer']> {
  const [row = {}] = await query(
    `WITH ${FIRST_ANSWERS},
     -- GREATEST skips nulls: the CASE keeps people with no answer out of the percentiles.
     waits AS (SELECT "first_at", CASE WHEN "first_at" IS NULL THEN NULL ELSE GREATEST(0, extract(epoch FROM "first_at" - "created_at")) END AS "wait" FROM firsts)
     SELECT count(*)::int AS "people", count("first_at")::int AS "answered",
       percentile_cont(0.5) WITHIN GROUP (ORDER BY "wait") AS "p50",
       percentile_cont(0.75) WITHIN GROUP (ORDER BY "wait") AS "p75",
       percentile_cont(0.9) WITHIN GROUP (ORDER BY "wait") AS "p90"
     FROM waits`,
    [since],
  );
  return { people: int(row.people), answered: int(row.answered), medianSeconds: seconds(row.p50), p75Seconds: seconds(row.p75), p90Seconds: seconds(row.p90) };
}

/**
 * People who did something in each workspace in each of the last four 7-day windows: sent a chat message, started a
 * run (not a routine's), asked Search, or changed a file themselves (a change event with no agent). Each person once a
 * week, and only the workspace's members: someone who left, a deployment's own scripts and anyone else who isn't a
 * member never count, so a week never has more active people than the workspace has members.
 */
async function weeklyActive(query: Query, now: Date): Promise<Omit<Scoreboard['weeklyActive'], 'weeks'>> {
  const start = new Date(now.getTime() - WEEKS * WEEK_MS);
  const rows = await query(
    `WITH acts AS (
       SELECT c."workspace_id", m."author_user_id"::text AS "person", m."created_at" AS "at"
         FROM "chat_messages" m JOIN "chats" c ON c."id" = m."chat_id"
         WHERE m."created_at" >= $1 AND m."author_user_id" IS NOT NULL
       UNION ALL
       SELECT r."workspace_id", r."started_by"::text, r."created_at" FROM "runs" r
         WHERE r."created_at" >= $1 AND r."routine_id" IS NULL
       UNION ALL
       SELECT a."workspace_id", a."user_id"::text, a."created_at" FROM "search_answers" a WHERE a."created_at" >= $1
       UNION ALL
       SELECT e."workspace_id", e."event"->'by'->>'userId', e."received_at" FROM "activity" e
         WHERE e."received_at" >= $1 AND e."event"->'by'->>'userId' IS NOT NULL
           AND COALESCE(jsonb_typeof(e."event"->'by'->'agent'), 'null') = 'null'
     ),
     weekly AS (
       SELECT a."workspace_id", floor(extract(epoch FROM $2::timestamptz - a."at") / 604800)::int AS "week", count(DISTINCT wm."user_id")::int AS "people"
       FROM acts a JOIN "workspace_members" wm ON wm."workspace_id" = a."workspace_id" AND wm."user_id"::text = a."person"
       WHERE a."at" < $2 GROUP BY 1, 2
     ),
     listed AS (
       SELECT w."id", w."name", w."slug", w."created_at",
         (SELECT count(*) FROM "workspace_members" wm WHERE wm."workspace_id" = w."id")::int AS "members",
         COALESCE(max(k."people") FILTER (WHERE k."week" = 0), 0) AS "w0",
         COALESCE(max(k."people") FILTER (WHERE k."week" = 1), 0) AS "w1",
         COALESCE(max(k."people") FILTER (WHERE k."week" = 2), 0) AS "w2",
         COALESCE(max(k."people") FILTER (WHERE k."week" = 3), 0) AS "w3"
       FROM "workspaces" w LEFT JOIN weekly k ON k."workspace_id" = w."id"
       GROUP BY w."id"
     )
     SELECT *, count(*) OVER ()::int AS "total" FROM listed
     ORDER BY "w0" DESC, "w1" DESC, "created_at" DESC, "id"
     LIMIT ${WEEKLY_ACTIVE_LIMIT}`,
    [start, now],
  );
  const total = rows[0] ? int(rows[0].total) : 0;
  return {
    workspaces: rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      slug: String(row.slug),
      createdAt: iso(row.created_at),
      members: int(row.members),
      active: [int(row.w0), int(row.w1), int(row.w2), int(row.w3)],
    })),
    more: Math.max(0, total - rows.length),
  };
}

/** Runs that ended in the window, and the failed ones by reason. Their errors' text is read here and never returned. */
async function failedRuns(query: Query, since: Date): Promise<Scoreboard['failedRuns']> {
  const [totals = {}] = await query(
    `SELECT count(*)::int AS "ended", count(*) FILTER (WHERE "status" = 'failed')::int AS "failed"
     FROM "runs" WHERE "finished_at" >= $1 AND "status" IN ('finished', 'failed', 'stopped')`,
    [since],
  );
  const errors = await query(
    `SELECT "error", count(*)::int AS "count" FROM "runs"
     WHERE "finished_at" >= $1 AND "status" = 'failed' GROUP BY "error" ORDER BY 2 DESC LIMIT 5000`,
    [since],
  );
  const byReason = new Map<FailureReason, number>();
  for (const row of errors) {
    const reason = failureReason(typeof row.error === 'string' ? row.error : null);
    byReason.set(reason, (byReason.get(reason) ?? 0) + int(row.count));
  }
  return {
    ended: int(totals.ended),
    failed: int(totals.failed),
    byReason: [...byReason]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || FAILURE_REASONS.indexOf(a.reason) - FAILURE_REASONS.indexOf(b.reason)),
  };
}

/** The limits people reached in the window. The stopped-run ones by the runner's own stop words (segment.rs). */
async function caps(query: Query, since: Date, now: Date, settings: ScoreboardSettings): Promise<Scoreboard['caps']> {
  const [row = {}] = await query(
    `SELECT
       (SELECT count(*) FROM "runs" r WHERE r."status" = 'stopped' AND r."finished_at" >= $1
          AND (r."summary" LIKE 'Stopped: the run reached its spending limit%' OR r."summary" LIKE 'Stopped: the run''s next model call could have gone past its spending limit%'))::int AS "run_spending_limit",
       (SELECT count(*) FROM "runs" r WHERE r."status" = 'stopped' AND r."finished_at" >= $1
          AND r."summary" LIKE 'Stopped: the run reached its time limit%')::int AS "run_time_limit",
       (SELECT count(*) FROM "runs" r WHERE r."status" = 'stopped' AND r."finished_at" >= $1
          AND r."summary" LIKE 'Stopped: a spending budget had too little left%')::int AS "spend_budget",
       (SELECT count(*) FROM "budget_notices" n WHERE n."level" = 100 AND n."created_at" >= $1)::int AS "budget_reached",
       (SELECT count(DISTINCT s."workspace_id") FROM "included_spend" s
          WHERE $3::numeric > 0 AND s."month" >= date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC')::date AND s."spent_cents" >= $3::numeric)::int AS "included_month",
       (SELECT count(*) FROM "included_spend_daily" d
          WHERE $4::numeric > 0 AND d."day" >= ($1::timestamptz AT TIME ZONE 'UTC')::date AND d."spent_cents" >= $4::numeric)::int AS "included_day",
       (SELECT count(*) FROM "sandbox_time_limits" l
          WHERE l."scope" <> 'instance' AND l."state" = 'reached' AND l."resets_at" > $2 AND NOT (l."overage" AND NOT l."cap_reached"))::int AS "sandbox_time",
       (SELECT count(*) FROM "routine_firings" f
          WHERE f."status" = 'skipped' AND f."reason" IN ('daily_limit', 'budget_spent') AND f."created_at" >= $1)::int AS "routine_skips"`,
    [since, now, settings.includedMonthlyCents, settings.includedDailyCents],
  );
  return CAPS.map((cap) => ({ cap, count: int(row[cap]) }));
}
