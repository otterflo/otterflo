import { Injectable } from '@nestjs/common';
import { LedgerService } from './ledger.service.js';
import { type SandboxMonth, SandboxTimeService } from '../../sandbox-time/services/sandbox-time.service.js';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { RunAgent, RunKind, RunModel, RunStatus, RunUsage } from '../../runs/lib/run-types.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { cents, monthKey } from '../lib/budget-math.js';
import type { UsageDto, UsageGroupDto, UsageRunDto } from '../dto/spend.dto.js';
import { monthParam } from './budgets.service.js';

interface UsageRow {
  id: string;
  kind: RunKind;
  chat_id: string | null;
  task_id: string | null;
  agent: RunAgent;
  model: RunModel;
  status: RunStatus;
  usage: RunUsage;
  created_at: Date;
  user_id: string;
  person_name: string | null;
  team_id: string | null;
  team_name: string | null;
  money: boolean;
  spent_cents: string;
  held_cents: string;
  priced: boolean;
  settled_at: Date | null;
}

/** The runs that cost most, listed in `topRuns`. */
const TOP_RUNS = 10;

interface Totals {
  costCents: number;
  inputTokens: number;
  outputTokens: number;
  runs: number;
}

const empty = (): Totals => ({ costCents: 0, inputTokens: 0, outputTokens: 0, runs: 0 });

/** What a month's runs cost, by team, person, agent and model (contracts/spend.md, "Usage"). */
@Injectable()
export class UsageService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly ledger: LedgerService,
    private readonly sandboxTime: SandboxTimeService,
  ) {}

  /** Owners and admins see the workspace; members only their own runs. */
  async usage(actor: Actor, workspaceId: string, monthValue?: string): Promise<UsageDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const month = monthParam(monthValue);
    const own = membership.role === 'member';
    const rows: UsageRow[] = await this.dataSource.query(
      // A deleted chat's runs keep counting, with no chat to open (contracts/product-api.md, "Pin, archive and delete").
      `SELECT r."id", r."kind", CASE WHEN dc."deleted_at" IS NULL THEN r."chat_id" END AS "chat_id", r."task_id", r."agent", r."model", r."status", r."usage", r."created_at",
              s."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name", s."team_id", tm."name" AS "team_name",
              s."money", s."spent_cents", s."held_cents", s."priced", s."settled_at"
       FROM "run_spend" s
       JOIN "runs" r ON r."id" = s."run_id"
       LEFT JOIN "chats" dc ON dc."id" = r."chat_id"
       LEFT JOIN "users" u ON u."id" = s."user_id"
       LEFT JOIN "teams" tm ON tm."id" = s."team_id"
       WHERE s."workspace_id" = $1 AND s."month" = $2 AND ($3::uuid IS NULL OR s."user_id" = $3::uuid)`,
      [workspaceId, month, own ? actor.userId : null],
    );
    const answers: AnswerRow[] = await this.dataSource.query(
      `SELECT a."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name", count(*)::int AS "count",
              COALESCE(sum(a."spent_cents"), 0) AS "spent_cents", COALESCE(sum(a."held_cents"), 0) AS "held_cents",
              COALESCE(sum(a."input_tokens"), 0)::bigint AS "input_tokens", COALESCE(sum(a."output_tokens"), 0)::bigint AS "output_tokens"
       FROM "search_answers" a LEFT JOIN "users" u ON u."id" = a."user_id"
       WHERE a."workspace_id" = $1 AND a."month" = $2 AND ($3::uuid IS NULL OR a."user_id" = $3::uuid)
       GROUP BY a."user_id", u."name", u."email"`,
      [workspaceId, month, own ? actor.userId : null],
    );
    // Memory's extraction calls, beside search answers (contracts/memory.md, "Cost").
    const extractions: AnswerRow[] = await this.dataSource.query(
      `SELECT a."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name", count(*)::int AS "count",
              COALESCE(sum(a."spent_cents"), 0) AS "spent_cents", COALESCE(sum(a."held_cents"), 0) AS "held_cents",
              COALESCE(sum(a."input_tokens"), 0)::bigint AS "input_tokens", COALESCE(sum(a."output_tokens"), 0)::bigint AS "output_tokens"
       FROM "memory_extractions" a LEFT JOIN "users" u ON u."id" = a."user_id"
       WHERE a."workspace_id" = $1 AND a."month" = $2 AND ($3::uuid IS NULL OR a."user_id" = $3::uuid)
       GROUP BY a."user_id", u."name", u."email"`,
      [workspaceId, month, own ? actor.userId : null],
    );
    // generate_image's calls (contracts/spend.md, "Images"): text and thinking, and the images' own tokens, as output.
    const images: AnswerRow[] = await this.dataSource.query(
      `SELECT a."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name", count(*)::int AS "count",
              COALESCE(sum(a."spent_cents"), 0) AS "spent_cents", COALESCE(sum(a."held_cents"), 0) AS "held_cents",
              COALESCE(sum(a."input_tokens"), 0)::bigint AS "input_tokens", COALESCE(sum(a."output_tokens" + a."image_tokens"), 0)::bigint AS "output_tokens"
       FROM "image_generations" a LEFT JOIN "users" u ON u."id" = a."user_id"
       WHERE a."workspace_id" = $1 AND a."month" = $2 AND ($3::uuid IS NULL OR a."user_id" = $3::uuid)
       GROUP BY a."user_id", u."name", u."email"`,
      [workspaceId, month, own ? actor.userId : null],
    );
    // Dictation's transcriptions (contracts/spend.md, "Dictation"): priced by the audio's length, which they add up too.
    const dictations: AnswerRow[] = await this.dataSource.query(
      `SELECT a."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name", count(*)::int AS "count",
              COALESCE(sum(a."spent_cents"), 0) AS "spent_cents", COALESCE(sum(a."held_cents"), 0) AS "held_cents",
              0::bigint AS "input_tokens", 0::bigint AS "output_tokens", COALESCE(sum(a."seconds"), 0) AS "seconds"
       FROM "dictations" a LEFT JOIN "users" u ON u."id" = a."user_id"
       WHERE a."workspace_id" = $1 AND a."month" = $2 AND ($3::uuid IS NULL OR a."user_id" = $3::uuid)
       GROUP BY a."user_id", u."name", u."email"`,
      [workspaceId, month, own ? actor.userId : null],
    );
    const usage = withAnswers(
      withAnswers(withAnswers(withAnswers(summarize(rows, { month: monthKey(month), own, viewer: actor.userId }), answers), extractions, 'memory'), images, 'images'),
      dictations,
      'dictation',
    );
    // A lead's row rolls up the runs its tree started (contracts/spend.md, "Usage").
    withTrees(usage, await this.trees(usage.topRuns.map((run) => run.runId)));
    // Otterflo's sandbox time, where this server counts it (contracts/run-locations.md, "What people see").
    if (this.sandboxTime.on) withSandboxTime(usage, await this.sandboxTime.month(workspaceId, monthKey(month), own ? actor.userId : null));
    // While the deployment includes models: the workspace's included allowance and what used it (contracts/spend.md, "Included AI").
    const included = await this.ledger.includedUsage(workspaceId, month);
    return included ? { ...usage, included } : usage;
  }

  /**
   * The runs each of these started, at any depth (its helpers, their retries and follow-ups, and
   * theirs), with what all of them and the run itself cost, whatever month each started in.
   */
  private async trees(runIds: readonly string[]): Promise<Map<string, TreeTotals>> {
    if (!runIds.length) return new Map();
    const rows: Array<{ top: string; helpers: number; cost: string | null }> = await this.dataSource.query(
      `WITH RECURSIVE "tree" AS (
         SELECT r."id" AS "top", r."id" FROM "runs" r WHERE r."id" = ANY($1::uuid[])
         UNION ALL
         SELECT t."top", c."id" FROM "runs" c JOIN "tree" t ON c."parent_run_id" = t."id"
       )
       SELECT t."top", (count(*) - 1)::int AS "helpers", sum(CASE WHEN s."money" THEN s."spent_cents" ELSE 0 END) AS "cost"
       FROM "tree" t LEFT JOIN "run_spend" s ON s."run_id" = t."id"
       GROUP BY t."top"`,
      [runIds],
    );
    return new Map(rows.map((row) => [row.top, { helpers: row.helpers, costCents: Number(row.cost ?? 0) }]));
  }
}

/** What a run's tree started and cost. */
export interface TreeTotals {
  helpers: number;
  costCents: number;
}

/** Puts each top run's tree on its row: 0 and its own cost for a run that started none. Exported for unit tests. */
export function withTrees(usage: UsageDto, trees: ReadonlyMap<string, TreeTotals>): UsageDto {
  for (const run of usage.topRuns) {
    const tree = trees.get(run.runId);
    run.helpers = tree?.helpers ?? 0;
    run.treeCostCents = tree && tree.helpers > 0 ? cents(Math.max(tree.costCents, run.costCents)) : run.costCents;
  }
  return usage;
}

/** A month's search answers, by person. */
interface AnswerRow {
  user_id: string;
  person_name: string | null;
  count: number;
  spent_cents: string;
  held_cents: string;
  input_tokens: string;
  output_tokens: string;
  /** Dictation's rows: the audio's seconds. */
  seconds?: string;
}

/**
 * Adds a month's search answers to its usage (contracts/spend.md, "Search answers"): `answers`, and
 * their cost and tokens in the totals and their person's row, never in runs' counts. Exported for unit tests.
 */
export function withAnswers(usage: UsageDto, rows: readonly AnswerRow[], line: 'answers' | 'memory' | 'images' | 'dictation' = 'answers'): UsageDto {
  const answers = { count: 0, costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0, ...(line === 'dictation' ? { seconds: 0 } : {}) };
  for (const row of rows) {
    const spent = Number(row.spent_cents);
    const held = Number(row.held_cents);
    const input = Number(row.input_tokens);
    const output = Number(row.output_tokens);
    answers.count += row.count;
    answers.costCents = cents(answers.costCents + spent);
    answers.heldCents = cents(answers.heldCents + held);
    answers.inputTokens += input;
    answers.outputTokens += output;
    if (answers.seconds !== undefined) answers.seconds = Math.round((answers.seconds + Number(row.seconds ?? 0)) * 100) / 100;
    usage.totals.costCents = cents(usage.totals.costCents + spent);
    usage.totals.heldCents = cents(usage.totals.heldCents + held);
    usage.totals.inputTokens += input;
    usage.totals.outputTokens += output;
    let person = usage.byPerson.find((group) => group.person?.userId === row.user_id);
    if (!person) {
      person = { person: { userId: row.user_id, name: row.person_name ?? 'Former member' }, costCents: 0, inputTokens: 0, outputTokens: 0, runs: 0 };
      usage.byPerson.push(person);
    }
    person.costCents = cents(person.costCents + spent);
    person.inputTokens += input;
    person.outputTokens += output;
  }
  usage.byPerson.sort((a, b) => b.costCents - a.costCents || b.runs - a.runs);
  return { ...usage, [line]: answers };
}

/** Adds a month's sandbox time to its usage: the month's seconds, and each group's. Exported for unit tests. */
export function withSandboxTime(usage: UsageDto, time: SandboxMonth): UsageDto {
  usage.sandbox = { includedSeconds: time.includedSeconds, usedSeconds: time.usedSeconds, overageSeconds: time.overageSeconds };
  usage.totals.sandboxSeconds = time.usedSeconds;
  for (const group of usage.byTeam) group.sandboxSeconds = time.byTeam.get(group.team?.id ?? null) ?? 0;
  for (const group of usage.byPerson) group.sandboxSeconds = group.person ? (time.byPerson.get(group.person.userId) ?? 0) : 0;
  for (const group of usage.byAgent) group.sandboxSeconds = group.agent ? (time.byAgent.get(group.agent.id) ?? 0) : 0;
  return usage;
}

/** Adds up a month's runs. Exported for unit tests. */
export function summarize(rows: UsageRow[], options: { month: string; own: boolean; viewer: string }): UsageDto {
  const totals = { ...empty(), heldCents: 0, unpricedRuns: 0 };
  const groups = {
    team: new Map<string, UsageGroupDto>(),
    person: new Map<string, UsageGroupDto>(),
    agent: new Map<string, UsageGroupDto>(),
    model: new Map<string, UsageGroupDto>(),
  };
  const runs: UsageRunDto[] = [];
  const add = (map: Map<string, UsageGroupDto>, key: string, make: () => UsageGroupDto, run: Totals) => {
    const group = map.get(key) ?? make();
    group.costCents = cents(group.costCents + run.costCents);
    group.inputTokens += run.inputTokens;
    group.outputTokens += run.outputTokens;
    group.runs += 1;
    map.set(key, group);
  };
  for (const row of rows) {
    const run: Totals = {
      costCents: row.money ? Number(row.spent_cents) : 0,
      inputTokens: Number(row.usage?.inputTokens ?? 0),
      outputTokens: Number(row.usage?.outputTokens ?? 0),
      runs: 1,
    };
    totals.costCents = cents(totals.costCents + run.costCents);
    totals.heldCents = cents(totals.heldCents + (row.settled_at ? 0 : Number(row.held_cents)));
    totals.inputTokens += run.inputTokens;
    totals.outputTokens += run.outputTokens;
    totals.runs += 1;
    if (row.money && row.settled_at && !row.priced) totals.unpricedRuns += 1;
    const team = row.team_id ? { id: row.team_id, name: row.team_name ?? 'Team' } : null;
    const person = { userId: row.user_id, name: row.person_name ?? 'Former member' };
    add(groups.team, row.team_id ?? '', () => ({ team, ...empty() }), run);
    add(groups.person, row.user_id, () => ({ person, ...empty() }), run);
    add(groups.agent, row.agent.id, () => ({ agent: { id: row.agent.id, name: row.agent.name }, ...empty() }), run);
    add(groups.model, `${row.model.provider}/${row.model.id}`, () => ({ model: { provider: row.model.provider, id: row.model.id }, ...empty() }), run);
    // Someone else's chat run: an owner or admin sees that it exists and what it cost, not its chat.
    const contentHidden = row.kind === 'chat' && row.user_id !== options.viewer;
    runs.push({
      runId: row.id,
      kind: row.kind,
      chatId: contentHidden ? null : row.chat_id,
      taskId: row.task_id,
      agent: { id: row.agent.id, name: row.agent.name },
      model: { provider: row.model.provider, id: row.model.id },
      person,
      team,
      status: row.status,
      costCents: run.costCents,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      createdAt: row.created_at,
      contentHidden,
      // Filled in for the top runs, from their trees (withTrees).
      helpers: 0,
      treeCostCents: run.costCents,
    });
  }
  const sorted = (map: Map<string, UsageGroupDto>) => [...map.values()].sort((a, b) => b.costCents - a.costCents || b.runs - a.runs);
  runs.sort((a, b) => b.costCents - a.costCents || b.createdAt.getTime() - a.createdAt.getTime());
  return {
    month: options.month,
    scope: options.own ? 'own' : 'workspace',
    totals,
    byTeam: sorted(groups.team),
    byPerson: sorted(groups.person),
    byAgent: sorted(groups.agent),
    byModel: sorted(groups.model),
    topRuns: runs.slice(0, TOP_RUNS),
    answers: { count: 0, costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0 },
  };
}

export type { UsageRow };
