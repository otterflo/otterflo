import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { HelperCaller } from '../lib/helper-caller.js';
import { notBuilt } from '../lib/helper-errors.js';
import type { PoolState } from '../lib/slices.js';
import type {
  HelperResult,
  HelpersList,
  HelperScope,
  HelpersPlan,
  HelperState,
  HelperView,
  MessageHelperAnswer,
  MessageHelperInput,
  ReviewAllAnswer,
  RunHelperField,
  StartHelpersAnswer,
  StartHelpersInput,
  StopHelperInput,
  SwarmSummary,
  LeadRef,
  WaitForHelpersAnswer,
  WaitForHelpersInput,
  HiddenHelper,
  HelperSpent,
} from '../lib/swarm-types.js';

const NOT_BUILT = 'Starting agents from a run';

/** A lead's pool now: its budget, what is reserved and spent, and what is left for new slices. */
export type SwarmPool = PoolState & { left: HelperSpent };

/**
 * The supervisor (contracts/agent-swarms.md): starts helpers through TaskRunsService, keeps their
 * swarm, answers the helper tools and the REST routes, and stops trees. It lives in the API's
 * database, never in a sandbox. The MCP tools (stream SW2) call the methods marked "tools"; spend
 * (SW3), privacy (SW4) and GitHub (SW6) read a tree through the methods marked for them.
 *
 * Every tool method throws an AppError whose code is one of the contract's ("Errors", lib/helper-errors.ts),
 * or a start check's (`budget_spent`, `included_spent`, `sandbox_time_spent`, `model_unpriced`), with a
 * plain message the agent can act on.
 */
@Injectable()
export class SwarmsService {
  // --- tools (SW2) ---------------------------------------------------------------------------------

  /**
   * Whether a caller gets the helper tools: a run while helpers are `enabled`, its depth is below
   * `maxDepth` and its agent isn't Antigravity; a local agent while helpers are `enabled`.
   */
  async toolsOn(_caller: HelperCaller): Promise<boolean> {
    return false;
  }

  /**
   * What a `start_helpers` call would start, checked in full (limits, slices, scopes, agents, places,
   * monthly budgets) and saving nothing: the start card's picture, with the estimate and its words.
   */
  async plan(_caller: HelperCaller, _input: StartHelpersInput): Promise<HelpersPlan> {
    throw notBuilt(NOT_BUILT);
  }

  /** `start_helpers`: all or nothing. Every helper is checked before any task is made; then tasks are made and runs started. */
  async start(_caller: HelperCaller, _input: StartHelpersInput): Promise<StartHelpersAnswer> {
    throw notBuilt(NOT_BUILT);
  }

  /** `list_helpers`: the caller's swarm (a run's own; a local agent's by `swarm`) and its helpers, in start order. */
  async list(_caller: HelperCaller, _query: { state?: HelperState[]; swarm?: string }): Promise<{ swarm: SwarmSummary | null; helpers: HelperView[] }> {
    throw notBuilt(NOT_BUILT);
  }

  /** `get_helper`: one helper, with its last 10 steps' titles and times. */
  async get(_caller: HelperCaller, _helper: string): Promise<HelperView & { recent: Array<{ title: string; at: string }> }> {
    throw notBuilt(NOT_BUILT);
  }

  /** `get_helper_result`: what a helper brought back, once it ended; reading it counts as using what it used. */
  async result(_caller: HelperCaller, _helper: string): Promise<HelperResult> {
    throw notBuilt(NOT_BUILT);
  }

  /** `wait_for_helpers`: a run never holds (done, or yield and the runner is told); a local agent's answer is done or waiting. */
  async wait(_caller: HelperCaller, _input: WaitForHelpersInput): Promise<WaitForHelpersAnswer> {
    throw notBuilt(NOT_BUILT);
  }

  /** `message_helper`: queued for the end of its turn, an interrupt, or a follow-up run on a helper that ended. */
  async message(_caller: HelperCaller, _input: MessageHelperInput): Promise<MessageHelperAnswer> {
    throw notBuilt(NOT_BUILT);
  }

  /** `stop_helper`: stops one of the caller's helpers as a person's stop does; a pending one never starts. */
  async stopHelper(_caller: HelperCaller, _input: StopHelperInput): Promise<{ stopped: true; helper: string }> {
    throw notBuilt(NOT_BUILT);
  }

  // --- scopes (SW2's scoped writes) ------------------------------------------------------------------

  /** A helper run's scope, for its writes through the MCP tools; null for a run that isn't a helper. */
  async scopeOf(_runId: string): Promise<HelperScope | null> {
    return null;
  }

  /** The working helper whose scope holds `path`, so a lead's own write there answers `scope_held`; null when none does. */
  async heldScope(_leadRun: Run, _path: string): Promise<{ helper: string; path: string } | null> {
    return null;
  }

  // --- reads for spend (SW3), privacy (SW4) and GitHub (SW6) ----------------------------------------

  /** A lead's pool: its budget, its own spend, the slices reserved by helpers going and what ended ones spent. Null for a run that leads no swarm. */
  async poolOf(_leadRunId: string): Promise<SwarmPool | null> {
    return null;
  }

  /** A helper run's `helper` field: its swarm, its lead, its scope, how it combines, its slice and attempt. Null for a run that isn't a helper. */
  async helperOf(_runId: string): Promise<RunHelperField | null> {
    return null;
  }

  // --- REST ---------------------------------------------------------------------------------------

  /** `GET /v1/runs/:runId/helpers`: who can see the run; rows hidden from readers who can't see a helper's task. */
  async helpersOfRun(_actor: Actor, _runId: string, _state?: string): Promise<HelpersList> {
    throw notBuilt(NOT_BUILT);
  }

  /** `GET /v1/swarms/:swarmId`: the swarm's person, and who can see its lead run. */
  async detail(_actor: Actor, _swarmId: string): Promise<{ swarm: SwarmSummary; lead: LeadRef; helpers: Array<HelperView | HiddenHelper> }> {
    throw notBuilt(NOT_BUILT);
  }

  /** `POST /v1/swarms/:swarmId/stop`: every helper of the swarm, without stopping its lead. */
  async stopSwarm(_actor: Actor, _swarmId: string): Promise<{ helpersStopping: number }> {
    throw notBuilt(NOT_BUILT);
  }

  /** `POST /v1/runs/:runId/review-all` and `POST /v1/swarms/:swarmId/review-all`: Keep all or Rewind all. */
  async reviewAll(_actor: Actor, _target: { runId: string } | { swarmId: string }, _decision: 'keep' | 'rewind'): Promise<ReviewAllAnswer> {
    throw notBuilt(NOT_BUILT);
  }
}
