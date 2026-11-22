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
import { MCP_APPROVALS_CHANNEL } from '../../runs/lib/run-events.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { approvalDetails, approvalTitle, redactInput } from '../lib/approval-text.js';

/** How often a held call reads its approval, in case a decision message was lost. */
const POLL_MS = 2_000;
/** After this many approvals of a run time out, its calls that need one are refused at once. */
export const MAX_EXPIRED_APPROVALS = 2;

/** The run a held tool call belongs to. */
export interface HeldRun {
  id: string;
  workspaceId: string;
  /** The person the run acts for: only they answer. */
  startedBy: string;
  agentName: string;
}

type Outcome =
  | { status: 'allowed' }
  | { status: 'denied'; message: string | null }
  | { status: 'canceled' }
  | { status: 'expired' }
  | { status: 'gone' };

const toolError = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] });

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
 * agent hangs up, or MCP_APPROVAL_TIMEOUT_SECONDS pass. Decisions come over Redis pub/sub from
 * whichever API instance took them; the held call also reads the approval every few seconds.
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
   * A call to a tool under Ask: null when it may run now, else the tool error the agent gets.
   * `grant` is an approval the person already allowed for this run and tool, which lets one call
   * through (the built-in agent sends the one it was resumed with).
   */
  async hold(input: { run: HeldRun; tool: string; args: Record<string, unknown>; grant: string | null; signal: AbortSignal }): Promise<CallToolResult | null> {
    const { run, tool, args } = input;
    if (input.grant && (await this.useGrant(input.grant, run.id, tool))) return null;
    if ((await this.expiredCount(run.id)) >= MAX_EXPIRED_APPROVALS) {
      return toolError(
        `${MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. ` +
          'Finish what you can without them, and say what you need in your last message.',
      );
    }

    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + this.timeoutSeconds * 1000);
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
      // The worker stops the run's clock while the call waits.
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
        );
      case 'canceled':
        return toolError(`The run ended before anyone answered, so ${tool} did not run.`);
      default:
        return toolError(
          `Nobody answered the approval for ${tool} within ${duration(this.timeoutSeconds)}, so it did not run. ` +
            "Don't wait for it: carry on without it, or say what you need in your last message.",
        );
    }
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

  /** Uses an allowed approval of this run and tool for one call. False when there is none to use. */
  private async useGrant(approvalId: string, runId: string, tool: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) return false;
    const result = (await this.dataSource.query(
      `UPDATE "approvals" SET "used_at" = now()
       WHERE "id" = $1 AND "run_id" = $2 AND "tool" = $3 AND "status" = 'allowed' AND "used_at" IS NULL RETURNING "id"`,
      [approvalId, runId, tool],
    )) as unknown[];
    const rows = Array.isArray(result[0]) ? (result[0] as unknown[]) : result;
    return rows.length > 0;
  }

  private async expiredCount(runId: string): Promise<number> {
    const rows = (await this.dataSource.query(`SELECT count(*)::int AS "count" FROM "approvals" WHERE "run_id" = $1 AND "status" = 'expired'`, [
      runId,
    ])) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }
}
