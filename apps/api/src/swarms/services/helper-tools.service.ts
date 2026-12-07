import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { ServerContext } from '@modelcontextprotocol/server';
import type { DataSource } from 'typeorm';
import { ChatsService } from '../../chats/services/chats.service.js';
import { AppError } from '../../common/lib/errors.js';
import type { CallRule, CallRules } from '../../mcp/lib/tool-gate.js';
import { PROGRESS_EVERY_MS } from '../../mcp/lib/local-session.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { HelperCaller } from '../lib/helper-caller.js';
import { helperToolError, type HelperToolset } from '../lib/helper-tools.js';
import { planPathOf } from '../lib/plan-file.js';
import {
  type HelperView,
  isEndedHelper,
  type HelpersPlan,
  type StartHelpersInput,
  type WaitForHelpersAnswer,
  type WaitForHelpersInput,
} from '../lib/swarm-types.js';
import { SwarmsService } from './swarms.service.js';

/** A waiting local call reads its helpers this often. */
const WAIT_POLL_MS = 2_000;
/** The longest a local session's wait_for_helpers holds, before its client's own timeout (contracts/agent-swarms.md, "wait_for_helpers"). */
export const WAIT_HOLD_SECONDS = 540;

/** What a start card says about a private chat's context (contracts/agent-swarms.md, "A private chat starting team tasks"). */
export interface PrivateContext {
  /** What the chat used that someone on the team can't open: folders, data sources, app accounts. */
  used: string[];
  team: string | null;
  text: string;
}

/** The start card's `start` (contracts/agent-swarms.md, "Approvals"): the plan the API checked, saving nothing. */
export interface StartCardData {
  helpers: HelpersPlan['helpers'];
  estimate: HelpersPlan['estimate'];
  words: string;
  pool: { maxCostCents: number; maxMinutes: number } | null;
  privateContext: PrivateContext | null;
  notes: string[];
}

/**
 * The helper tools for one MCP caller (contracts/agent-swarms.md, "The MCP tools"), on top of the
 * supervisor (SwarmsService), and the gate's part for them: a start is checked in full before its
 * card, its card shows what it would start, and some starts always ask. A local session's
 * `wait_for_helpers` holds as `check_approval` does; a run's never holds.
 */
@Injectable()
export class HelperToolsService {
  private readonly logger = new Logger('HelperTools');

  constructor(
    private readonly swarms: SwarmsService,
    private readonly chats: ChatsService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * The helper tools for a caller, or null when it doesn't get them (helpers off, a run at its depth,
   * Antigravity…). `holdSeconds`: how long a local session's wait may hold; `signal`: the agent hung up.
   */
  async for(
    caller: HelperCaller,
    options: {
      holdSeconds: number;
      signal: AbortSignal;
      /** Whether its person allowed this call on its card themselves, by the call's arguments (the gate held it). */
      answeredFor?: (args: object) => { by: string; approvalId: string | null } | null;
    },
  ): Promise<HelperToolset | null> {
    if (!(await this.swarms.toolsOn(caller))) return null;
    const local = caller.kind === 'local';
    // A run's call its person allowed on its card: a start on their own plan goes ahead only so (contracts/agent-swarms.md, "Plans").
    const asAnswered = (args: object): HelperCaller => {
      const answered = caller.kind === 'run' ? (options.answeredFor?.(args) ?? null) : null;
      return answered && caller.kind === 'run' ? { ...caller, answered } : caller;
    };
    return {
      local,
      start: async (input) => this.withPlan(caller, await this.swarms.start(asAnswered(input), startInput(input, local))),
      list: (input) => this.swarms.list(caller, { ...(input.state ? { state: input.state } : {}), ...(local && input.swarm ? { swarm: input.swarm } : {}) }),
      get: (input) => this.swarms.get(caller, input.helper),
      result: (input) => this.swarms.result(caller, input.helper),
      wait: (input, call) => (local ? this.hold(caller, input, options, call) : this.swarms.wait(caller, { helpers: input.helpers, until: input.until })),
      message: (input) => this.swarms.message(asAnswered(input), input),
      stop: (input) => this.swarms.stopHelper(caller, input),
    };
  }

  /**
   * The gate's part for the helper tools (contracts/agent-swarms.md, "Approvals"): `start_helpers`
   * is checked in full first (a start that can't start answers its error and asks nobody), its card
   * carries what it would start, and a private chat's start or a plan helper's always asks.
   * `message_helper` to a helper that ended starts a run, so it follows `start_helpers`' rule.
   */
  callRules(caller: HelperCaller): CallRules {
    return async (tool, args, rules) => {
      if (tool === 'start_helpers') return this.startRule(caller, args, rules);
      if (tool === 'message_helper') return this.followUpRule(caller, args, rules);
      return null;
    };
  }

  private async startRule(caller: HelperCaller, args: Record<string, unknown>, rules: Record<string, ToolRuleValue>): Promise<CallRule> {
    const local = caller.kind === 'local';
    let plan: HelpersPlan;
    try {
      plan = await this.swarms.plan(caller, startInput(args as unknown as StartHelpersInput, local));
    } catch (error) {
      const refusal = helperToolError(error);
      if (refusal) return { refusal };
      throw error;
    }
    // Off holds whatever the start would be; nothing more to work out.
    if (ruleForTool('start_helpers', rules, false) === 'off') return {};
    const privateContext = caller.kind === 'run' ? await this.privateContext(caller.run, plan) : null;
    const forced = plan.estimate.plan ? 'plan' : privateContext ? 'private_context' : null;
    const start: StartCardData = {
      helpers: plan.helpers,
      estimate: plan.estimate,
      words: plan.words,
      pool: caller.kind === 'run' ? { maxCostCents: caller.run.budget.maxCostCents, maxMinutes: caller.run.budget.maxMinutes } : poolOf(args),
      privateContext,
      notes: notesOf(plan),
    };
    const count = plan.helpers.length;
    return {
      ...(forced ? { alwaysAsk: true } : {}),
      card: {
        title: `Start ${count} agent${count === 1 ? '' : 's'}?`,
        details: privateContext?.text ?? plan.words,
        card: { kind: 'start', start: start as unknown as Record<string, unknown>, forced },
      },
    };
  }

  private async followUpRule(caller: HelperCaller, args: Record<string, unknown>, rules: Record<string, ToolRuleValue>): Promise<CallRule | null> {
    const helper = typeof args.helper === 'string' ? args.helper : '';
    let view: HelperView;
    try {
      view = await this.swarms.get(caller, helper);
    } catch (error) {
      const refusal = helperToolError(error);
      if (refusal) return { refusal };
      throw error;
    }
    if (!isEndedHelper(view.state)) return null;
    // A follow-up on the person's own plan always asks, as its start did (contracts/agent-swarms.md, "Plans", 6).
    const onPlan = view.where?.billing?.model === 'plan';
    return {
      rule: ruleForTool('start_helpers', rules, false),
      ...(onPlan ? { alwaysAsk: true } : {}),
      card: {
        title: `Start a follow-up run on ${view.helper}?`,
        details: `${view.agent.name} runs again on ${view.helper} "${view.task.title}" with the message.`,
        ...(onPlan ? { card: { kind: 'start', start: {}, forced: 'plan' } } : {}),
      },
    };
  }

  /**
   * Whether a chat lead's start shares more than the helpers' teams could open (contracts/agent-swarms.md,
   * "A private chat starting team tasks"): the chat's share-check for the people of each helper's
   * team. A task lead's helpers are in its own team, which read everything it read: no check.
   */
  async privateContext(run: Run, plan: HelpersPlan): Promise<PrivateContext | null> {
    if (run.kind !== 'chat' || !run.chatId) return null;
    const check = await this.shareCheck(run, plan.helpers.map((helper) => helper.team));
    if (!check.ask) return null;
    const used = [...new Set(check.teams.flatMap((team) => [...team.folders, ...team.dataSources, ...team.plugins]))];
    const team = check.teams[0]?.name ?? null;
    return { used, team, text: check.words ?? `Everyone on ${team ?? 'the team'} will see these tasks and what the agents do on them.` };
  }

  /**
   * The share-check before a chat run starts agents, answered as the privacy stream's
   * HelperShareCheckService answers it (`{ ask, teams, words }`, contracts/chat-sharing.md): the
   * chat's share-check (`ChatsService.shareCheck`) for every member of each helper's team. A chat that
   * isn't its person's own can't be checked by them: the start always asks.
   */
  private async shareCheck(run: Run, teams: readonly string[]): Promise<ShareCheckAnswer> {
    const actor = { userId: run.startedBy, name: '', email: '', image: null, apiKey: null, activeWorkspaceId: run.workspaceId };
    const counts = new Map<string, number>();
    for (const name of teams) counts.set(name, (counts.get(name) ?? 0) + 1);
    const hiding: ShareCheckAnswer['teams'] = [];
    for (const [name, tasks] of counts) {
      const others = (await this.teamMembers(run.workspaceId, name)).filter((userId) => userId !== run.startedBy);
      if (!others.length) continue;
      try {
        const check = await this.chats.shareCheck(actor, run.chatId!, others.slice(0, 100));
        const people = check.people.filter((person) => person.hidden.length || person.dataSources.length || person.plugins.length);
        if (!people.length) continue;
        hiding.push({
          name,
          tasks,
          folders: [...new Set(people.flatMap((person) => person.hidden.map((folder) => `/${folder.name}`)))],
          dataSources: [...new Set(people.flatMap((person) => person.dataSources.map((source) => source.name)))],
          plugins: [...new Set(people.flatMap((person) => person.plugins.map((account) => account.name)))],
        });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return { ask: true, teams: [{ name, tasks, folders: [], dataSources: [], plugins: [] }], words: `Everyone on ${name} will see ${tasksWords(tasks)}.` };
      }
    }
    if (!hiding.length) return { ask: false, teams: [], words: null };
    const used = [...new Set(hiding.flatMap((team) => [...team.folders, ...team.dataSources, ...team.plugins]))];
    const names = listWords(hiding.map((team) => team.name));
    const tasks = hiding.reduce((sum, team) => sum + team.tasks, 0);
    return { ask: true, teams: hiding, words: `This chat used ${listWords(used)}, which some of ${names} can't open. Everyone on ${names} will see ${tasksWords(tasks)}.` };
  }

  /** The people on a team, by its name: everyone in the workspace for its General team. */
  private async teamMembers(workspaceId: string, team: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT m."user_id" FROM "teams" t JOIN "workspace_members" m ON m."workspace_id" = t."workspace_id"
       WHERE t."workspace_id" = $1 AND t."name" = $2
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, team],
    );
    return rows.map((row) => row.user_id);
  }

  /** A chat lead's answer names its plan file (contracts/agent-swarms.md, "A lead that stays"). */
  private async withPlan<T extends { note: string }>(caller: HelperCaller, answer: T): Promise<T & { plan?: string }> {
    if (caller.kind !== 'run' || caller.run.kind !== 'chat' || !caller.run.chatId) return answer;
    const rows: Array<{ title: string | null }> = await this.dataSource.query(`SELECT "title" FROM "chats" WHERE "id" = $1`, [caller.run.chatId]);
    const plan = planPathOf(rows[0]?.title ?? null);
    return { ...answer, plan, note: `${answer.note} Keep your plan in ${plan} with write_file, and read it first each time you wake.` };
  }

  /**
   * A local session's wait (contracts/agent-swarms.md, "`wait_for_helpers`"): it holds as
   * `check_approval` does, reading its helpers every 2 seconds, with progress every 15 seconds when
   * the client sent a `progressToken`, until they're done, the hold ends, or the agent hangs up.
   */
  private async hold(caller: HelperCaller, input: WaitForHelpersInput, options: { holdSeconds: number; signal: AbortSignal }, call?: ServerContext): Promise<WaitForHelpersAnswer> {
    const deadline = Date.now() + Math.max(1, options.holdSeconds) * 1000;
    const token = call?.mcpReq._meta?.progressToken;
    let nextProgress = Date.now() + PROGRESS_EVERY_MS;
    const hungUp = aborted(options.signal);
    // Without `helpers`, it waits for those going when it is called: kept for the whole hold, so their ends are what it answers.
    let asked = input;
    for (;;) {
      const answer = await this.swarms.wait(caller, asked);
      if (answer.status === 'done' || options.signal.aborted || Date.now() >= deadline) return answer;
      if (!asked.helpers?.length && answer.going.length) asked = { ...input, helpers: answer.going.map((helper) => helper.helper) };
      if (token !== undefined && Date.now() >= nextProgress) {
        nextProgress = Date.now() + PROGRESS_EVERY_MS;
        const waiting = answer as Extract<WaitForHelpersAnswer, { status: 'waiting' }>;
        const ended = waiting.ended?.length ?? 0;
        const total = ended + waiting.going.length;
        await call!.mcpReq
          .notify({ method: 'notifications/progress', params: { progressToken: token, progress: ended, total, message: progressWords(ended, total, waiting.going) } })
          .catch(() => undefined);
      }
      await Promise.race([sleep(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now()))), hungUp]);
    }
  }
}

/** The share-check's answer, as HelperShareCheckService gives it (contracts/chat-sharing.md, "Before a chat run starts agents"). */
interface ShareCheckAnswer {
  ask: boolean;
  teams: Array<{ name: string; tasks: number; folders: string[]; dataSources: string[]; plugins: string[] }>;
  words: string | null;
}

/** "this task and what the agent does on it", "these 3 tasks and what the agents do on them". */
function tasksWords(count: number): string {
  return count === 1 ? 'this task and what the agent does on it' : `these ${count} tasks and what the agents do on them`;
}

/** "A", "A and B", "A, B and C", "A, B, C, D and 2 more". */
function listWords(names: readonly string[]): string {
  const shown = names.slice(0, 4);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  if (shown.length <= 1) return shown[0] ?? '';
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** "2 of 3 helpers finished · DEV-15 is working". */
export function progressWords(ended: number, total: number, going: readonly Pick<HelperView, 'helper' | 'state'>[]): string {
  const head = `${ended} of ${total} helper${total === 1 ? '' : 's'} finished`;
  const first = going[0];
  if (!first) return head;
  const state = first.state === 'needs_person' ? 'is waiting for its person' : first.state === 'pending' ? 'waits for a free place' : first.state === 'queued' ? 'is starting' : 'is working';
  return `${head} · ${first.helper} ${state}`;
}

/** A start's input as the supervisor takes it: `swarm` and `pool` only for a local session. */
function startInput(input: StartHelpersInput, local: boolean): StartHelpersInput {
  return { helpers: input.helpers, ...(local && input.swarm ? { swarm: input.swarm } : {}), ...(local && input.pool ? { pool: input.pool } : {}) };
}

/** A local session's new pool as the call asked for it, for the card. */
function poolOf(args: Record<string, unknown>): { maxCostCents: number; maxMinutes: number } | null {
  const pool = args.pool && typeof args.pool === 'object' ? (args.pool as { maxCostCents?: unknown; maxMinutes?: unknown }) : null;
  if (!pool || typeof pool.maxCostCents !== 'number' || typeof pool.maxMinutes !== 'number') return null;
  return { maxCostCents: pool.maxCostCents, maxMinutes: pool.maxMinutes };
}

/** The card's notes: where a run can't check out a repo ("No repo checkout on Alex's MacBook Pro."). */
function notesOf(plan: HelpersPlan): string[] {
  const places = new Set(plan.helpers.filter((helper) => helper.where.where.startsWith('mac:') || helper.where.where.startsWith('runner:')).map((helper) => helper.where.name));
  return [...places].map((name) => `No repo checkout on ${name}.`);
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

