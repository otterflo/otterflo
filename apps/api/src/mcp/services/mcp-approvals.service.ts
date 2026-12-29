import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { redactInput } from '@otterflo/policy';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { cardToReplace, closeReplaced } from '../../approvals/lib/replaced-cards.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { macHoldSeconds } from '../../runners/lib/runner-types.js';
import { MCP_APPROVALS_CHANNEL } from '../../runs/lib/run-events.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { approvalDetails, approvalTitle, type CardText } from '../lib/approval-text.js';
import { PLAN_TOOL } from '../../plans/lib/plan-words.js';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { agentLabel, LOCAL_CARD_SECONDS, NOBODY_ANSWERING_SECONDS, PROGRESS_EVERY_MS, type TerminalDecision } from '../lib/local-session.js';

/** How often a held call reads its approval, in case a decision message was lost. */
const POLL_MS = 2_000;
/** After this many approvals of a run time out, its calls that need one are refused at once. */
export const MAX_EXPIRED_APPROVALS = 2;
/**
 * A local session (contracts/agents-anywhere.md, "Asking"): an agent signed in with OAuth, or a
 * client with an API key, acting for its person outside any run.
 */
export interface LocalSession {
  workspaceId: string;
  /** The person: only they answer. */
  userId: string;
  personName: string;
  connectionId: string | null;
  apiKeyId: string | null;
  /** "Claude Code on Alex's Mac", for the card. */
  agent: { id: string | null; name: string; device: string | null };
  /** How long a call is held for its card (`localHoldSeconds`). */
  holdSeconds: number;
}

/** How a local session's held call ends. */
export type LocalOutcome =
  | { status: 'allowed'; approvalId: string }
  | { status: 'denied'; approvalId: string; message: string | null }
  | { status: 'waiting'; approvalId: string; expiresAt: Date }
  | { status: 'expired'; approvalId: string }
  /** Its call ran already: a card lets one call through. */
  | { status: 'used'; approvalId: string }
  /** A newer card of the session's took its place (contracts/plugins.md, "Changing a card that waits"). */
  | { status: 'replaced'; approvalId: string; by: string }
  | { status: 'gone' };

/** A local card as check_approval reads it: the call it was made for, kept beside it. */
export interface LocalCard {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  callDigest: string | null;
  /**
   * The call was too large to keep for check_approval (over MAX_KEPT_CALL_BYTES): only the held call
   * itself, or a retry with the card's `requestState`, runs it.
   */
  notKept: boolean;
  expiresAt: Date | null;
  /** A write to an app account: the API runs it once allowed, and check_approval reads its result. */
  plugin: boolean;
}

const sessionKey = (session: Pick<LocalSession, 'connectionId' | 'apiKeyId'>) =>
  session.connectionId ? `connection:${session.connectionId}` : `key:${session.apiKeyId}`;
const NOBODY_PREFIX = 'otterflo:mcp:nobody-answering:';
/** A local card's call (its digest and arguments), for check_approval: never shown on the card. */
const LOCAL_CALL_PREFIX = 'otterflo:mcp:local-call:';
/**
 * The largest call a local card keeps in Redis for check_approval to run later (its arguments as
 * JSON). A larger one, a file sent as base64 above all (contracts/agent-runs.md, "Files as
 * base64"), keeps only its digest: it runs when its own held call is allowed, or when a 2026-07-28
 * client retries it with the card's answer; check_approval says to call again.
 */
export const MAX_KEPT_CALL_BYTES = 1024 * 1024;
const EXPIRED_IN_A_ROW_PREFIX = 'otterflo:mcp:expired-in-a-row:';
/** How often this instance ends local cards nobody answered. */
const LOCAL_SWEEP_MS = 30_000;
/** `RETURNING` rows from a `dataSource.query` UPDATE: Postgres answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/** Redis keys saying an MCP server instance holds a plugin card's call (contracts/plugins.md, "Waiting actions"). */
const PLUGIN_HELD_PREFIX = 'otterflo:plugins:held:';

/** The run a held tool call belongs to. */
export interface HeldRun {
  id: string;
  workspaceId: string;
  /** The person the run acts for: only they answer. */
  startedBy: string;
  agentName: string;
  /** The run's agent's harness: an Antigravity run's calls are held for less (`macHoldSeconds`). */
  harness?: string;
}

type Outcome =
  | { status: 'allowed' }
  | { status: 'denied'; message: string | null }
  /** `by`: the newer card that took its place. */
  | { status: 'canceled'; by: string | null }
  | { status: 'expired' }
  /** The card it was to take the place of ended first, so it was never made. */
  | { status: 'late' }
  /** Its person wrote to the agent about it (contracts/plugins.md, "A message about a card"): the card waits on, its call doesn't. */
  | { status: 'let_go' }
  | { status: 'gone' };

/** How a write card's hold ended, for the call it held. */
export type HeldPluginCard =
  | { status: 'allowed' | 'expired' | 'late'; approvalId: string }
  | { status: 'refused'; approvalId: string | null; result: CallToolResult }
  /**
   * It waits on without its call. `letGo`: its person wrote to the agent about it. `until`: when it
   * ends, for a card too big to keep, whose `rest` is held on here, since only its call has its files.
   */
  | { status: 'waiting'; approvalId: string; letGo: boolean; until: Date | null; rest: Promise<HeldPluginCard> | null };

/** Why a held call did not run, for clients that show it (the built-in agent's runner): `_meta.otterflo.approval`. */
export type ApprovalRefusal = 'denied' | 'expired' | 'canceled';

/** A tool error; one that answers an approval says which way in `_meta`, the text still says why for the agent. */
const toolError = (text: string, approval?: ApprovalRefusal): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text }],
  ...(approval ? { _meta: { otterflo: { approval } } } : {}),
});

/** "5 minutes", "90 seconds". */
export function duration(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/**
 * Tool calls the MCP server holds for an approval. A run token's call to a tool under Ask gets an
 * approval card for the person the run acts for, and waits until they answer, the run ends, the
 * agent hangs up, or MCP_APPROVAL_TIMEOUT_SECONDS pass (less for some agents: `holdSeconds`).
 * Decisions come over Redis pub/sub from whichever API instance took them; the held call also
 * reads the approval every few seconds.
 */
@Injectable()
export class McpApprovalsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(McpApprovalsService.name);
  private readonly waiters = new Map<string, () => void>();
  private subscriber: Redis | null = null;
  private closing = false;
  private sweep: NodeJS.Timeout | null = null;
  readonly timeoutSeconds: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly streams: RunStreamsService,
    private readonly redis: RedisService,
    private readonly events: MeEventsHub,
    private readonly toolRules: ToolRulesService,
    @InjectEnv() env: Env,
  ) {
    this.timeoutSeconds = env.MCP_APPROVAL_TIMEOUT_SECONDS;
  }

  async onApplicationBootstrap(): Promise<void> {
    this.subscriber = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.subscriber.on('error', () => undefined);
    this.subscriber.on('message', (_channel: string, message: string) => {
      try {
        const { approvalId } = JSON.parse(message) as { approvalId?: string };
        if (approvalId) this.waiters.get(approvalId)?.();
      } catch {
        // Not ours.
      }
    });
    await this.subscriber.subscribe(MCP_APPROVALS_CHANNEL).catch((error) => {
      // ioredis subscribes again when it reconnects; held calls read their approval meanwhile.
      this.logger.warn(`Could not subscribe to approval decisions yet: ${String(error)}`);
    });
    this.sweep = setInterval(() => void this.expireLocalCards(), LOCAL_SWEEP_MS);
    this.sweep.unref();
  }

  beforeApplicationShutdown(): void {
    this.closing = true;
    if (this.sweep) clearInterval(this.sweep);
    for (const wake of this.waiters.values()) wake();
    this.subscriber?.disconnect();
  }

  /**
   * How long a run's call is held, in seconds: MCP_APPROVAL_TIMEOUT_SECONDS, or less for an agent
   * whose own MCP client gives up sooner (Antigravity: 150, `agy` waits 3 minutes).
   */
  holdSeconds(run: Pick<HeldRun, 'harness'>): number {
    return macHoldSeconds(run.harness, this.timeoutSeconds);
  }

  /** A call to a tool under Ask: null when it may run now, else the tool error the agent gets. */
  async hold(input: {
    run: HeldRun;
    tool: string;
    args: Record<string, unknown>;
    signal: AbortSignal;
    /** Called every 15 seconds while the call waits (a client that sent a `progressToken`). */
    progress?: (elapsedSeconds: number) => Promise<void>;
    /**
     * The card's words when the caller has its own (a server run's push: the git proxy's), and what it
     * carries beside its input (a start_helpers card's `start`: contracts/agent-swarms.md, "Approvals").
     */
    card?: { title: string; details: string; card?: Record<string, unknown> };
    /** Hears who allowed the card, when someone did: a start on a person's own plan needs their own yes. */
    onAllowed?: (answered: { by: string; approvalId: string }) => void;
    /**
     * Its own answer to a denial, instead of "said no to <tool>": a plan card's Change plan and Cancel
     * (contracts/agent-runs.md, "Plan first").
     */
    denied?: (denial: { approvalId: string; message: string | null }) => Promise<CallToolResult>;
    /** Its own answer when nobody answered in time, given how long the call was held. */
    expired?: (seconds: number) => CallToolResult;
    /** How long to hold it, when not as long as any call under Ask (`holdSeconds`): a plan card for Codex (planHoldSeconds). */
    seconds?: number;
  }): Promise<CallToolResult | null> {
    const { run, tool, args } = input;
    if ((await this.expiredCount(run.id)) >= MAX_EXPIRED_APPROVALS) {
      return toolError(
        `${MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. ` +
          'Finish what you can without them, and say what you need in your last message.',
      );
    }

    const approvalId = randomUUID();
    const seconds = Math.min(input.seconds ?? Infinity, this.holdSeconds(run));
    const expiresAt = new Date(Date.now() + seconds * 1000);
    const onAbort = () => this.wake(approvalId);
    input.signal.addEventListener('abort', onAbort, { once: true });

    let outcome: Outcome = { status: 'gone' };
    let held = false;
    const started = Date.now();
    const progress = input.progress;
    const ticker = progress ? setInterval(() => void progress(Math.round((Date.now() - started) / 1000)).catch(() => undefined), PROGRESS_EVERY_MS) : null;
    try {
      await this.streams.appendEvent(run.id, 'approval.requested', {
        approval: {
          id: approvalId,
          runId: run.id,
          tool,
          title: input.card?.title ?? approvalTitle(tool, args),
          details: input.card?.details ?? approvalDetails(run.agentName, tool, args),
          input: redactInput(args),
          requestedFor: run.startedBy,
          createdAt: new Date().toISOString(),
          status: 'pending',
          source: 'mcp',
          expiresAt: expiresAt.toISOString(),
          ...(input.card?.card ? { card: input.card.card } : {}),
        },
      });
      // The runner stops the run's clock while the call waits.
      await this.streams.hold(run.id, approvalId, 'hold').then(
        () => (held = true),
        (error: unknown) => this.logger.warn(`Run ${run.id}: could not pause its clock for approval ${approvalId}: ${String(error)}`),
      );
      outcome = await this.wait(approvalId, expiresAt, input.signal);
      if (outcome.status === 'expired' || outcome.status === 'gone') outcome = await this.expire(approvalId, run.id);
    } catch (error) {
      this.logger.error(`Run ${run.id}: holding ${tool} for an approval failed: ${String(error)}`);
      return toolError('Otterflo could not ask for an approval just now. Try again in a moment.');
    } finally {
      if (ticker) clearInterval(ticker);
      this.waiters.delete(approvalId);
      input.signal.removeEventListener('abort', onAbort);
      if (held) await this.streams.hold(run.id, approvalId, 'release').catch(() => undefined);
    }

    switch (outcome.status) {
      case 'allowed': {
        const used = (await this.dataSource.query(`UPDATE "approvals" SET "used_at" = now() WHERE "id" = $1 AND "used_at" IS NULL RETURNING "decided_by"`, [
          approvalId,
        ])) as unknown[];
        const by = returned<{ decided_by: string | null }>(used)[0]?.decided_by ?? null;
        if (by && input.onAllowed) input.onAllowed({ by, approvalId });
        return null;
      }
      case 'denied':
        if (input.denied) return input.denied({ approvalId, message: outcome.message });
        return toolError(
          outcome.message
            ? `The person you work for said no to ${tool}: ${outcome.message} Don't try it again; carry on without it.`
            : `The person you work for said no to ${tool}. Don't try it again; carry on without it, or say what you need in your last message.`,
          'denied',
        );
      case 'canceled':
        return toolError(`The run ended before anyone answered, so ${tool} did not run.`, 'canceled');
      default:
        if (input.expired) return input.expired(seconds);
        return toolError(
          `Nobody answered the approval for ${tool} within ${duration(seconds)}, so it did not run. ` +
            "Don't wait for it: carry on without it, or say what you need in your last message.",
          'expired',
        );
    }
  }

  /**
   * A local session's write to an app account under Ask (contracts/agents-anywhere.md, "Rules":
   * "A write that asks gets a card, as a run's does"): the card, with `plugin` and 24 hours, held
   * for as long as the session's client waits (`holdSeconds`). Unanswered by then it stays pending
   * as a waiting action, and the call answers `waiting` for check_approval. While held, a Redis key
   * says so, so a decision made meanwhile is left to the holder. With `replaces` it takes the place
   * of another card of the session's, or is `late` when that one ended first: then none was made.
   */
  async holdLocalPluginCard(input: {
    session: LocalSession;
    signal: AbortSignal;
    card: { title: string; details: string; plugin: Record<string, unknown> };
    args: Record<string, unknown>;
    replaces?: string | null;
    expiresAt: Date;
    onCard: (approvalId: string) => Promise<void>;
    progress?: (elapsedSeconds: number) => Promise<void>;
  }): Promise<
    | { status: 'allowed' | 'waiting' | 'late'; approvalId: string }
    | { status: 'denied'; approvalId: string; message: string | null }
    | { status: 'replaced'; approvalId: string; by: string }
  > {
    const { session } = input;
    const approvalId = randomUUID();
    const heldKey = `${PLUGIN_HELD_PREFIX}${approvalId}`;
    await this.redis.client.set(heldKey, '1', 'EX', session.holdSeconds + 60).catch(() => undefined);
    const replaces = input.replaces ?? null;
    try {
      // Its call is kept first, so a yes that comes at once has one to send.
      await input.onCard(approvalId);
      const made = await this.dataSource.transaction(async (manager) => {
        const query = (sql: string, params: unknown[]) => manager.query(sql, params);
        const older = replaces && (await cardToReplace(query, replaces, { workspaceId: session.workspaceId, userId: session.userId, session }, { hold: true }));
        if (replaces && !(older && older.waits)) return false;
        await manager.query(
          `INSERT INTO "approvals" ("id", "run_id", "connection_id", "api_key_id", "agent", "workspace_id", "requested_for", "tool", "title", "details", "input", "status", "source", "expires_at", "plugin")
           VALUES ($1, NULL, $2, $3, $4, $5, $6, 'run_plugin_api', $7, $8, $9, 'pending', 'mcp', $10, $11)`,
          [
            approvalId,
            session.connectionId,
            session.apiKeyId,
            JSON.stringify(session.agent),
            session.workspaceId,
            session.userId,
            input.card.title,
            input.card.details,
            JSON.stringify(redactInput(input.args)),
            input.expiresAt,
            JSON.stringify({ ...input.card.plugin, ...(replaces ? { replaces } : {}) }),
          ],
        );
        if (older) await closeReplaced(query, older.id, approvalId);
        return true;
      });
      if (!made) return { status: 'late', approvalId };
      await this.events
        .publish(
          'approval',
          [approvalId, ...(replaces ? [replaces] : [])].map((id) => ({ userId: session.userId, data: { workspaceId: session.workspaceId, approvalId: id } })),
        )
        .catch((error: unknown) => this.logger.warn(`Could not announce approval ${approvalId}: ${String(error)}`));
      let outcome = await this.holdLocal({ session, approvalId, expiresAt: input.expiresAt, signal: input.signal, progress: input.progress });
      if (outcome.status === 'waiting' || outcome.status === 'gone') {
        // Unanswered within the hold, or the agent hung up: it waits as an action, and runs when the person allows it.
        // From here an answer is the decision hook's: read once more, in case one just landed.
        await this.redis.client.del(heldKey).catch(() => undefined);
        const answered = await this.read(approvalId);
        if (answered) outcome = await this.settle(session, approvalId, answered);
      }
      if (outcome.status === 'allowed' || outcome.status === 'used') return { status: 'allowed', approvalId };
      if (outcome.status === 'denied') return { status: 'denied', approvalId, message: outcome.message };
      if (outcome.status === 'replaced') return outcome;
      await this.dataSource.query(
        `UPDATE "approvals" SET "plugin" = COALESCE("plugin", '{}'::jsonb) || '{"waiting": true}'::jsonb WHERE "id" = $1 AND "status" = 'pending'`,
        [approvalId],
      );
      return { status: 'waiting', approvalId };
    } finally {
      await this.redis.client.del(heldKey).catch(() => undefined);
    }
  }

  /**
   * A write to an app account under Ask (contracts/plugins.md, "Approval cards for writes"): its
   * card carries `plugin` (the preview) and expires at `expiresAt` (24 hours), while the call is
   * held for MCP_APPROVAL_TIMEOUT_SECONDS only (less for some agents: `holdSeconds`). Unanswered
   * by then, the card stays pending as a waiting action (`plugin.waiting`), the run goes on, and
   * the call answers `waiting`. A Redis key says the card is held, so a decision made meanwhile
   * is left to the holder. Its person's message about the card ends the hold too, so the agent
   * reads it. A card too big to keep (`plugin.tooBig`: its files are in this call alone) ends with
   * the hold instead, and the call answers `expired`; after such a message it is held on here
   * without its agent. With `replaces` it takes the place of another card where its event is
   * stored, or is `late` when that one ended first.
   */
  async holdPluginCard(input: {
    run: HeldRun;
    args: Record<string, unknown>;
    signal: AbortSignal;
    card: { title: string; details: string; plugin: Record<string, unknown> };
    replaces?: string | null;
    expiresAt: Date;
    onCard: (approvalId: string) => Promise<void>;
  }): Promise<HeldPluginCard> {
    const { run } = input;
    const replaces = input.replaces ?? null;
    const approvalId = randomUUID();
    const seconds = this.holdSeconds(run);
    const deadline = new Date(Date.now() + seconds * 1000);
    const tooBig = input.card.plugin.tooBig === true;
    const expiresAt = (tooBig ? deadline : input.expiresAt).toISOString();
    const onAbort = () => this.wake(approvalId);
    input.signal.addEventListener('abort', onAbort, { once: true });
    const heldKey = `${PLUGIN_HELD_PREFIX}${approvalId}`;
    let held = false;
    let rest: Promise<HeldPluginCard> | null = null;
    const saysWaiting = () =>
      this.streams
        .appendEvent(run.id, 'approval.resolved', { approvalId, status: 'waiting', decision: null, by: null })
        .catch((error: unknown) => this.logger.warn(`Could not record that approval ${approvalId} waits: ${String(error)}`));
    try {
      await this.redis.client.set(heldKey, '1', 'EX', seconds + 60).catch(() => undefined);
      await input.onCard(approvalId);
      await this.streams.appendEvent(run.id, 'approval.requested', {
        approval: {
          id: approvalId,
          runId: run.id,
          tool: 'run_plugin_api',
          title: input.card.title,
          details: input.card.details,
          input: redactInput(input.args),
          requestedFor: run.startedBy,
          createdAt: new Date().toISOString(),
          status: 'pending',
          source: 'mcp',
          expiresAt,
          plugin: { ...input.card.plugin, ...(replaces ? { replaces } : {}), waitsUntil: expiresAt },
        },
      });
      await this.streams.hold(run.id, approvalId, 'hold').then(
        () => (held = true),
        (error: unknown) => this.logger.warn(`Run ${run.id}: could not pause its clock for approval ${approvalId}: ${String(error)}`),
      );
      let outcome = await this.wait(approvalId, deadline, input.signal, { replaces, letsGo: true });
      if (tooBig && outcome.status === 'let_go') {
        rest = this.holdOn(run, approvalId, deadline);
        // Its caller sees to how it ends; one that fails before they do is no crash.
        rest.catch(() => undefined);
        await saysWaiting();
        return { status: 'waiting', approvalId, letGo: true, until: deadline, rest };
      }
      if (tooBig && (outcome.status === 'expired' || outcome.status === 'gone')) {
        // Closed while it is still held: a yes that lands now either counts here, or its person hears it came too late.
        outcome = await this.expire(approvalId, run.id);
      } else if (outcome.status === 'expired' || outcome.status === 'gone' || outcome.status === 'let_go') {
        const letGo = outcome.status === 'let_go';
        // The hold is over: a decision from now on is the decision hook's. Read once more, in case one just landed.
        await this.redis.client.del(heldKey).catch(() => undefined);
        outcome = (await this.read(approvalId, { replaces })) ?? { status: 'expired' };
        if (outcome.status === 'expired') {
          await this.dataSource.query(
            `UPDATE "approvals" SET "plugin" = COALESCE("plugin", '{}'::jsonb) || '{"waiting": true}'::jsonb WHERE "id" = $1 AND "status" = 'pending'`,
            [approvalId],
          );
          await saysWaiting();
          return { status: 'waiting', approvalId, letGo, until: null, rest: null };
        }
      }
      return this.ended(approvalId, outcome);
    } catch (error) {
      this.logger.error(`Run ${run.id}: holding a plugin call for an approval failed: ${String(error)}`);
      return { status: 'refused', approvalId: null, result: toolError('Otterflo could not ask for an approval just now. Try again in a moment.') };
    } finally {
      input.signal.removeEventListener('abort', onAbort);
      if (!rest) await this.stopHolding(approvalId);
      if (held) await this.streams.hold(run.id, approvalId, 'release').catch(() => undefined);
    }
  }

  /** A card too big to keep once its agent went on: held here until its own end, whatever the agent does meanwhile. */
  private async holdOn(run: Pick<HeldRun, 'id'>, approvalId: string, deadline: Date): Promise<HeldPluginCard> {
    try {
      const outcome = await this.wait(approvalId, deadline, new AbortController().signal);
      return this.ended(approvalId, outcome.status === 'expired' || outcome.status === 'gone' ? await this.expire(approvalId, run.id) : outcome);
    } finally {
      await this.stopHolding(approvalId);
    }
  }

  /** From here an answer to a write card is the decision hook's to act on. */
  private async stopHolding(approvalId: string): Promise<void> {
    this.waiters.delete(approvalId);
    await this.redis.client.del(`${PLUGIN_HELD_PREFIX}${approvalId}`).catch(() => undefined);
  }

  /** How a write card's hold ended, with the words for its agent when the call doesn't go out. */
  private ended(approvalId: string, outcome: Outcome): HeldPluginCard {
    if (outcome.status === 'allowed' || outcome.status === 'late' || outcome.status === 'expired') return { status: outcome.status, approvalId };
    const refused = (text: string, why: ApprovalRefusal): HeldPluginCard => ({ status: 'refused', approvalId, result: toolError(text, why) });
    if (outcome.status === 'denied') {
      return refused(
        outcome.message
          ? `The person you work for said no: ${outcome.message} Don't try it again; carry on without it.`
          : "The person you work for said no. Don't try it again; carry on without it, or say what you need in your last message.",
        'denied',
      );
    }
    const newer = outcome.status === 'canceled' && outcome.by;
    return refused(newer ? "Your newer card took this one's place, so this one did not go out." : 'The run ended before anyone answered, so the call did not run.', 'canceled');
  }

  /** Whether an MCP server instance holds a plugin card's call now. */
  async pluginCardHeld(approvalId: string): Promise<boolean> {
    return (await this.redis.client.exists(`${PLUGIN_HELD_PREFIX}${approvalId}`).catch(() => 0)) === 1;
  }

  // --- Local sessions (contracts/agents-anywhere.md, "Asking", "Waiting") -------------------------

  /** Whether a session's asks answer at once: two of its cards expired in a row, within 15 minutes. */
  async nobodyAnswering(session: Pick<LocalSession, 'connectionId' | 'apiKeyId'>): Promise<boolean> {
    return (await this.redis.client.exists(`${NOBODY_PREFIX}${sessionKey(session)}`).catch(() => 0)) === 1;
  }

  /**
   * A card for a local session's call, waiting 10 minutes in the person's Inbox and announced to
   * their Otterflo app (`approval` on `GET /v1/me/events`). The call it lets through is kept beside
   * it, unshown, so check_approval runs exactly that call.
   */
  async createLocalCard(
    session: LocalSession,
    tool: string,
    args: Record<string, unknown>,
    callDigest: string,
    /**
     * The card's words, when the tool says more than its input does (delete_chat's chat), and what it
     * carries beside its input (a start_helpers card's `start`).
     */
    card?: (CardText & { card?: Record<string, unknown> }) | null,
  ): Promise<{ approvalId: string; expiresAt: Date }> {
    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + LOCAL_CARD_SECONDS * 1000);
    await this.dataSource.query(
      `INSERT INTO "approvals" ("id", "run_id", "connection_id", "api_key_id", "agent", "workspace_id", "requested_for", "tool", "title", "details", "input", "status", "source", "expires_at", "card")
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', 'mcp', $11, $12)`,
      [
        approvalId,
        session.connectionId,
        session.apiKeyId,
        JSON.stringify(session.agent),
        session.workspaceId,
        session.userId,
        tool,
        card?.title ?? approvalTitle(tool, args),
        card?.details ?? approvalDetails(agentLabel(session.agent), tool, args),
        JSON.stringify(redactInput(args)),
        expiresAt,
        card?.card ? JSON.stringify(card.card) : null,
      ],
    );
    // The call itself only when it is small: a card never holds megabytes in Redis for 70 minutes.
    const call = JSON.stringify({ digest: callDigest, args });
    const kept = Buffer.byteLength(call) <= MAX_KEPT_CALL_BYTES ? call : JSON.stringify({ digest: callDigest, notKept: true });
    await this.redis.client.set(`${LOCAL_CALL_PREFIX}${approvalId}`, kept, 'EX', LOCAL_CARD_SECONDS + 3600);
    await this.events
      .publish('approval', [{ userId: session.userId, data: { workspaceId: session.workspaceId, approvalId } }])
      .catch((error: unknown) => this.logger.warn(`Could not announce approval ${approvalId}: ${String(error)}`));
    return { approvalId, expiresAt };
  }

  /**
   * Holds a local session's call for its card: until the person answers, the hold ends
   * (`holdSeconds`, never past the card), or the agent hangs up. `progress` runs every 15 seconds
   * meanwhile. check_approval holds an existing card the same way.
   */
  async holdLocal(input: {
    session: LocalSession;
    approvalId: string;
    expiresAt: Date;
    signal: AbortSignal;
    progress?: (elapsedSeconds: number) => Promise<void>;
  }): Promise<LocalOutcome> {
    const { session, approvalId } = input;
    const deadline = new Date(Math.min(Date.now() + session.holdSeconds * 1000, input.expiresAt.getTime()));
    const onAbort = () => this.wake(approvalId);
    input.signal.addEventListener('abort', onAbort, { once: true });
    const started = Date.now();
    const progress = input.progress;
    const ticker = progress ? setInterval(() => void progress(Math.round((Date.now() - started) / 1000)).catch(() => undefined), PROGRESS_EVERY_MS) : null;
    try {
      const outcome = await this.wait(approvalId, deadline, input.signal);
      if (outcome.status === 'gone') return { status: 'gone' };
      if (outcome.status === 'expired') {
        if (input.expiresAt.getTime() > Date.now()) return { status: 'waiting', approvalId, expiresAt: input.expiresAt };
        await this.expireLocal(approvalId);
        // A decision that landed at the last moment still counts.
        const after = await this.read(approvalId);
        return after && (after.status === 'allowed' || after.status === 'denied') ? this.settle(session, approvalId, after) : { status: 'expired', approvalId };
      }
      return this.settle(session, approvalId, outcome);
    } finally {
      if (ticker) clearInterval(ticker);
      this.waiters.delete(approvalId);
      input.signal.removeEventListener('abort', onAbort);
    }
  }

  /** A card of this session, with the call it was made for; null when it isn't one of theirs. */
  async localCard(session: Pick<LocalSession, 'userId' | 'workspaceId' | 'connectionId' | 'apiKeyId'>, approvalId: string): Promise<LocalCard | null> {
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) return null;
    const rows = (await this.dataSource.query(
      `SELECT "id", "tool", "expires_at", "connection_id", "api_key_id", "plugin" IS NOT NULL AS "plugin" FROM "approvals"
       WHERE "id" = $1 AND "workspace_id" = $2 AND "requested_for" = $3 AND "run_id" IS NULL`,
      [approvalId, session.workspaceId, session.userId],
    )) as Array<{ id: string; tool: string; expires_at: Date | null; connection_id: string | null; api_key_id: string | null; plugin: boolean }>;
    const row = rows[0];
    // Another session's card, even the same person's: each agent waits on its own.
    if (!row || row.connection_id !== session.connectionId || row.api_key_id !== session.apiKeyId) return null;
    const call = await this.redis.client.get(`${LOCAL_CALL_PREFIX}${approvalId}`).catch(() => null);
    const parsed = call ? (JSON.parse(call) as { digest?: string; args?: Record<string, unknown>; notKept?: boolean }) : null;
    return { id: row.id, tool: row.tool, args: parsed?.args ?? {}, callDigest: parsed?.digest ?? null, notKept: parsed?.notKept === true, expiresAt: row.expires_at, plugin: row.plugin };
  }

  /**
   * The person's answer from their agent's terminal (form elicitation, a 2026-07-28 client): the
   * card answered as them, once. Always allow also allows the tool for them from now on.
   */
  async answerLocal(session: LocalSession, approvalId: string, answer: { decision: TerminalDecision; note: string | null }): Promise<LocalOutcome> {
    const status = answer.decision === 'deny' ? 'denied' : 'allowed';
    const updated = returned<{ tool: string }>(
      (await this.dataSource.query(
        `UPDATE "approvals" SET "status" = $2, "decision" = $3, "message" = $4, "decided_at" = now(), "decided_by" = $5
         WHERE "id" = $1 AND "requested_for" = $5 AND "run_id" IS NULL AND "status" = 'pending' AND ("expires_at" IS NULL OR "expires_at" > now())
         RETURNING "tool"`,
        [approvalId, status, answer.decision, answer.note, session.userId],
      )) as unknown[],
    );
    if (updated[0]) {
      if (answer.decision === 'always_allow') await this.toolRules.allowForPerson(session.workspaceId, session.userId, updated[0].tool);
      await this.redis.client.publish(MCP_APPROVALS_CHANNEL, JSON.stringify({ approvalId })).catch(() => undefined);
      await this.events.publish('approval', [{ userId: session.userId, data: { workspaceId: session.workspaceId, approvalId } }]).catch(() => undefined);
    }
    const decided = await this.read(approvalId);
    if (!decided || decided.status === 'expired' || decided.status === 'canceled') return { status: 'expired', approvalId };
    return this.settle(session, approvalId, decided);
  }

  /** An answered card: allowed lets its call through once, denied says so; the session answers again. */
  private async settle(session: Pick<LocalSession, 'connectionId' | 'apiKeyId'>, approvalId: string, outcome: Outcome): Promise<LocalOutcome> {
    if (outcome.status === 'canceled' && outcome.by) return { status: 'replaced', approvalId, by: outcome.by };
    await this.redis.client.del(`${EXPIRED_IN_A_ROW_PREFIX}${sessionKey(session)}`).catch(() => undefined);
    if (outcome.status === 'denied') return { status: 'denied', approvalId, message: outcome.message };
    if (outcome.status !== 'allowed') return { status: 'expired', approvalId };
    const used = returned<{ id: string }>(
      (await this.dataSource.query(`UPDATE "approvals" SET "used_at" = now() WHERE "id" = $1 AND "used_at" IS NULL RETURNING "id"`, [approvalId])) as unknown[],
    );
    return used.length ? { status: 'allowed', approvalId } : { status: 'used', approvalId };
  }

  /** Ends a local card nobody answered, counting it for its session. */
  private async expireLocal(approvalId: string): Promise<void> {
    const updated = returned<{ connection_id: string | null; api_key_id: string | null }>(
      (await this.dataSource.query(
        `UPDATE "approvals" SET "status" = 'expired', "decided_at" = now() WHERE "id" = $1 AND "status" = 'pending' AND "run_id" IS NULL
         RETURNING "connection_id", "api_key_id"`,
        [approvalId],
      )) as unknown[],
    );
    for (const row of updated) await this.countExpired({ connectionId: row.connection_id, apiKeyId: row.api_key_id });
  }

  /** Two cards of one session expiring in a row make its next asks answer at once, for 15 minutes. */
  private async countExpired(session: Pick<LocalSession, 'connectionId' | 'apiKeyId'>): Promise<void> {
    const key = `${EXPIRED_IN_A_ROW_PREFIX}${sessionKey(session)}`;
    const count = await this.redis.client.incr(key).catch(() => 0);
    await this.redis.client.expire(key, 86_400).catch(() => undefined);
    if (count >= MAX_EXPIRED_APPROVALS) {
      await this.redis.client.set(`${NOBODY_PREFIX}${sessionKey(session)}`, '1', 'EX', NOBODY_ANSWERING_SECONDS).catch(() => undefined);
      await this.redis.client.del(key).catch(() => undefined);
    }
  }

  /** Ends local cards past their 10 minutes that no held call ended (the agent stopped waiting). */
  private async expireLocalCards(): Promise<void> {
    try {
      const updated = returned<{ connection_id: string | null; api_key_id: string | null }>(
        (await this.dataSource.query(
          // Write cards to app accounts end in the plugins' own hourly sweep, with their calls.
          `UPDATE "approvals" SET "status" = 'expired', "decided_at" = now()
           WHERE "run_id" IS NULL AND "plugin" IS NULL AND "status" = 'pending' AND "expires_at" < now() RETURNING "connection_id", "api_key_id"`,
        )) as unknown[],
      );
      for (const row of updated) await this.countExpired({ connectionId: row.connection_id, apiKeyId: row.api_key_id });
    } catch (error) {
      this.logger.warn(`Could not end local approval cards: ${String(error)}`);
    }
  }

  /** Has a held call look at its card now. */
  private wake(approvalId: string): void {
    this.waiters.get(approvalId)?.();
  }

  /** Waits for a decision, the deadline, the run's end or the agent hanging up; with `letsGo`, for its person's message about the card too. */
  private async wait(approvalId: string, expiresAt: Date, signal: AbortSignal, options: { replaces?: string | null; letsGo?: boolean } = {}): Promise<Outcome> {
    for (;;) {
      // Anew for each look, and before it: a wake-up counts once, also one that comes while it looks.
      const woken = new Promise<void>((resolve) => this.waiters.set(approvalId, resolve));
      const decided = await this.read(approvalId, options);
      if (decided) return decided;
      if (signal.aborted || this.closing) return { status: 'gone' };
      const left = expiresAt.getTime() - Date.now();
      if (left <= 0) return { status: 'expired' };
      await Promise.race([woken, sleep(Math.min(POLL_MS, left))]);
    }
  }

  /**
   * The approval's outcome once someone decided or the run ended; null while it is pending or not
   * stored yet. One that `replaces` another is never stored once that one ended, both read in one look.
   * `letsGo`: a pending one is `let_go` once it says that it waits without its call.
   */
  private async read(approvalId: string, { replaces = null, letsGo = false }: { replaces?: string | null; letsGo?: boolean } = {}): Promise<Outcome | null> {
    const rows = (await this.dataSource.query(
      `SELECT "id", "status", "message", "plugin"->>'replacedBy' AS "by", COALESCE(("plugin"->>'waiting')::boolean, false) AS "let_go",
         "status" = 'pending' AND ("expires_at" IS NULL OR "expires_at" > now()) AS "waits"
       FROM "approvals" WHERE "id" = ANY($1::uuid[])`,
      [[approvalId, ...(replaces ? [replaces] : [])]],
    )) as Array<{ id: string; status: string; message: string | null; by: string | null; let_go: boolean; waits: boolean }>;
    const row = rows.find((one) => one.id === approvalId);
    if (!row) return replaces && !rows.some((one) => one.id === replaces && one.waits) ? { status: 'late' } : null;
    if (row.status === 'pending') return letsGo && row.let_go ? { status: 'let_go' } : null;
    if (row.status === 'allowed') return { status: 'allowed' };
    if (row.status === 'denied') return { status: 'denied', message: row.message };
    if (row.status === 'expired') return { status: 'expired' };
    return { status: 'canceled', by: row.by };
  }

  /**
   * Ends an approval nobody answered. A decision that landed at the last moment still counts.
   * The card goes away for the person, and the run's status goes back to running.
   */
  private async expire(approvalId: string, runId: string): Promise<Outcome> {
    const updated = (await this.dataSource.query(
      `UPDATE "approvals" SET "status" = 'expired', "decided_at" = now() WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`,
      [approvalId],
    )) as unknown[];
    const rows = Array.isArray(updated[0]) ? (updated[0] as unknown[]) : updated;
    if (!rows.length) {
      const decided = await this.read(approvalId);
      if (decided && decided.status !== 'expired') return decided;
    }
    // Also when the card isn't stored yet: the event comes after it, so it expires when it is.
    await this.streams
      .appendEvent(runId, 'approval.resolved', { approvalId, status: 'expired', decision: null, by: null })
      .catch((error: unknown) => this.logger.warn(`Could not record that approval ${approvalId} expired: ${String(error)}`));
    return { status: 'expired' };
  }

  /** The run's expired approvals; an unanswered plan isn't one of them (contracts/agent-runs.md, "Plan first"). */
  private async expiredCount(runId: string): Promise<number> {
    const rows = (await this.dataSource.query(`SELECT count(*)::int AS "count" FROM "approvals" WHERE "run_id" = $1 AND "status" = 'expired' AND "tool" <> $2`, [
      runId,
      PLAN_TOOL,
    ])) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }
}
