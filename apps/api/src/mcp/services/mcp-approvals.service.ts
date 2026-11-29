import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { macHoldSeconds } from '../../runners/lib/runner-types.js';
import { MCP_APPROVALS_CHANNEL } from '../../runs/lib/run-events.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { approvalDetails, approvalTitle, redactInput } from '../lib/approval-text.js';

/** How often a held call reads its approval, in case a decision message was lost. */
const POLL_MS = 2_000;
/** After this many approvals of a run time out, its calls that need one are refused at once. */
export const MAX_EXPIRED_APPROVALS = 2;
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
  | { status: 'canceled' }
  | { status: 'expired' }
  | { status: 'gone' };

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
  readonly timeoutSeconds: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly streams: RunStreamsService,
    private readonly redis: RedisService,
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
  }

  beforeApplicationShutdown(): void {
    this.closing = true;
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
  async hold(input: { run: HeldRun; tool: string; args: Record<string, unknown>; signal: AbortSignal }): Promise<CallToolResult | null> {
    const { run, tool, args } = input;
    if ((await this.expiredCount(run.id)) >= MAX_EXPIRED_APPROVALS) {
      return toolError(
        `${MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. ` +
          'Finish what you can without them, and say what you need in your last message.',
      );
    }

    const approvalId = randomUUID();
    const seconds = this.holdSeconds(run);
    const expiresAt = new Date(Date.now() + seconds * 1000);
    let wake: () => void = () => {};
    const woken = new Promise<void>((resolve) => (wake = resolve));
    this.waiters.set(approvalId, () => wake());
    const onAbort = () => wake();
    input.signal.addEventListener('abort', onAbort, { once: true });

    let outcome: Outcome = { status: 'gone' };
    let held = false;
    try {
      await this.streams.appendEvent(run.id, 'approval.requested', {
        approval: {
          id: approvalId,
          runId: run.id,
          tool,
          title: approvalTitle(tool, args),
          details: approvalDetails(run.agentName, tool, args),
          input: redactInput(args),
          requestedFor: run.startedBy,
          createdAt: new Date().toISOString(),
          status: 'pending',
          source: 'mcp',
          expiresAt: expiresAt.toISOString(),
        },
      });
      // The runner stops the run's clock while the call waits.
      await this.streams.hold(run.id, approvalId, 'hold').then(
        () => (held = true),
        (error: unknown) => this.logger.warn(`Run ${run.id}: could not pause its clock for approval ${approvalId}: ${String(error)}`),
      );
      outcome = await this.wait(approvalId, expiresAt, woken, input.signal);
      if (outcome.status === 'expired' || outcome.status === 'gone') outcome = await this.expire(approvalId, run.id);
    } catch (error) {
      this.logger.error(`Run ${run.id}: holding ${tool} for an approval failed: ${String(error)}`);
      return toolError('Otterflo could not ask for an approval just now. Try again in a moment.');
    } finally {
      this.waiters.delete(approvalId);
      input.signal.removeEventListener('abort', onAbort);
      if (held) await this.streams.hold(run.id, approvalId, 'release').catch(() => undefined);
    }

    switch (outcome.status) {
      case 'allowed':
        await this.dataSource.query(`UPDATE "approvals" SET "used_at" = now() WHERE "id" = $1 AND "used_at" IS NULL`, [approvalId]);
        return null;
      case 'denied':
        return toolError(
          outcome.message
            ? `The person you work for said no to ${tool}: ${outcome.message} Don't try it again; carry on without it.`
            : `The person you work for said no to ${tool}. Don't try it again; carry on without it, or say what you need in your last message.`,
          'denied',
        );
      case 'canceled':
        return toolError(`The run ended before anyone answered, so ${tool} did not run.`, 'canceled');
      default:
        return toolError(
          `Nobody answered the approval for ${tool} within ${duration(seconds)}, so it did not run. ` +
            "Don't wait for it: carry on without it, or say what you need in your last message.",
          'expired',
        );
    }
  }

  /**
   * A write to an app account under Ask (contracts/plugins.md, "Approval cards for writes"): its
   * card carries `plugin` (the preview) and expires at `expiresAt` (24 hours), while the call is
   * held for MCP_APPROVAL_TIMEOUT_SECONDS only (less for some agents: `holdSeconds`). Unanswered
   * by then, the card stays pending as a waiting action (`plugin.waiting`), the run goes on, and
   * the call answers `waiting`. A Redis key says the card is held, so a decision made meanwhile
   * is left to the holder.
   */
  async holdPluginCard(input: {
    run: HeldRun;
    args: Record<string, unknown>;
    signal: AbortSignal;
    card: { title: string; details: string; plugin: Record<string, unknown> };
    expiresAt: Date;
    onCard: (approvalId: string) => Promise<void>;
  }): Promise<{ status: 'allowed' | 'waiting'; approvalId: string } | { status: 'refused'; approvalId: string | null; result: CallToolResult }> {
    const { run } = input;
    const approvalId = randomUUID();
    const seconds = this.holdSeconds(run);
    const deadline = new Date(Date.now() + seconds * 1000);
    let wake: () => void = () => {};
    const woken = new Promise<void>((resolve) => (wake = resolve));
    this.waiters.set(approvalId, () => wake());
    const onAbort = () => wake();
    input.signal.addEventListener('abort', onAbort, { once: true });
    const heldKey = `${PLUGIN_HELD_PREFIX}${approvalId}`;
    let held = false;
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
          expiresAt: input.expiresAt.toISOString(),
          plugin: input.card.plugin,
        },
      });
      await this.streams.hold(run.id, approvalId, 'hold').then(
        () => (held = true),
        (error: unknown) => this.logger.warn(`Run ${run.id}: could not pause its clock for approval ${approvalId}: ${String(error)}`),
      );
      let outcome = await this.wait(approvalId, deadline, woken, input.signal);
      if (outcome.status === 'expired' || outcome.status === 'gone') {
        // The hold is over: a decision from now on is the decision hook's. Read once more, in case one just landed.
        await this.redis.client.del(heldKey).catch(() => undefined);
        outcome = (await this.read(approvalId)) ?? { status: 'expired' };
        if (outcome.status === 'expired') {
          await this.dataSource.query(
            `UPDATE "approvals" SET "plugin" = COALESCE("plugin", '{}'::jsonb) || '{"waiting": true}'::jsonb WHERE "id" = $1 AND "status" = 'pending'`,
            [approvalId],
          );
          await this.streams
            .appendEvent(run.id, 'approval.resolved', { approvalId, status: 'waiting', decision: null, by: null })
            .catch((error: unknown) => this.logger.warn(`Could not record that approval ${approvalId} waits: ${String(error)}`));
          return { status: 'waiting', approvalId };
        }
      }
      if (outcome.status === 'allowed') return { status: 'allowed', approvalId };
      if (outcome.status === 'denied') {
        return {
          status: 'refused',
          approvalId,
          result: toolError(
            outcome.message
              ? `The person you work for said no: ${outcome.message} Don't try it again; carry on without it.`
              : "The person you work for said no. Don't try it again; carry on without it, or say what you need in your last message.",
            'denied',
          ),
        };
      }
      return { status: 'refused', approvalId, result: toolError('The run ended before anyone answered, so the call did not run.', 'canceled') };
    } catch (error) {
      this.logger.error(`Run ${run.id}: holding a plugin call for an approval failed: ${String(error)}`);
      return { status: 'refused', approvalId: null, result: toolError('Otterflo could not ask for an approval just now. Try again in a moment.') };
    } finally {
      this.waiters.delete(approvalId);
      input.signal.removeEventListener('abort', onAbort);
      await this.redis.client.del(heldKey).catch(() => undefined);
      if (held) await this.streams.hold(run.id, approvalId, 'release').catch(() => undefined);
    }
  }

  /** Whether an MCP server instance holds a plugin card's call now. */
  async pluginCardHeld(approvalId: string): Promise<boolean> {
    return (await this.redis.client.exists(`${PLUGIN_HELD_PREFIX}${approvalId}`).catch(() => 0)) === 1;
  }

  /** Waits for a decision, the deadline, the run's end or the agent hanging up. */
  private async wait(approvalId: string, expiresAt: Date, woken: Promise<void>, signal: AbortSignal): Promise<Outcome> {
    for (;;) {
      const decided = await this.read(approvalId);
      if (decided) return decided;
      if (signal.aborted || this.closing) return { status: 'gone' };
      const left = expiresAt.getTime() - Date.now();
      if (left <= 0) return { status: 'expired' };
      await Promise.race([woken, sleep(Math.min(POLL_MS, left))]);
    }
  }

  /** The approval's outcome once someone decided or the run ended; null while it is pending or not stored yet. */
  private async read(approvalId: string): Promise<Outcome | null> {
    const rows = (await this.dataSource.query(`SELECT "status", "message" FROM "approvals" WHERE "id" = $1`, [approvalId])) as Array<{
      status: string;
      message: string | null;
    }>;
    const row = rows[0];
    if (!row || row.status === 'pending') return null;
    if (row.status === 'allowed') return { status: 'allowed' };
    if (row.status === 'denied') return { status: 'denied', message: row.message };
    if (row.status === 'expired') return { status: 'expired' };
    return { status: 'canceled' };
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

  private async expiredCount(runId: string): Promise<number> {
    const rows = (await this.dataSource.query(`SELECT count(*)::int AS "count" FROM "approvals" WHERE "run_id" = $1 AND "status" = 'expired'`, [
      runId,
    ])) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }
}
