import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, IsNull, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { requireSignedIn, switchedOn } from '../../auth/lib/looser.js';
import { conflict, forbidden, invalid, notFound, rateLimited, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { RUN_EVENTS_STREAM } from '../../runs/lib/run-events.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ClaimAnswer, CreatedRunnerDto, HeartbeatAnswer, HeartbeatDto, RunnerDto, UpdateRunnerDto } from '../dto/runners.dto.js';
import { RunnerLease } from '../entities/runner-lease.entity.js';
import { belowMinVersion, cleanHealth, cleanMacState, cleanPower, SERVER_HARNESSES, serverRemovedMessage } from '../lib/runner-heartbeat.js';
import { RunnerReleasesService } from './runner-releases.service.js';
import { Runner } from '../entities/runner.entity.js';
import { hashToken, mintToken, RUN_LEASE_PREFIX, RUNNER_TOKEN_PREFIX } from '../lib/runner-tokens.js';
import {
  claudeCodeOf,
  cleanList,
  cleanMacAccounts,
  DEFAULT_KEEP_AWAKE,
  DEFAULT_WHEN_AWAY,
  keepAwakeOf,
  HEARTBEAT_SECONDS,
  inboxKey,
  INBOX_MAX_LENGTH,
  INBOX_TTL_SECONDS,
  type InboxItem,
  isOnline,
  LOST_RUN_SECONDS,
  lostRunMessage,
  MAC_HARNESSES,
  macAccountsOf,
  macLostRunMessage,
  MACS_NEED_THE_APP,
  macTurnedOffMessage,
  MAX_MACS,
  MAX_RUNNERS,
  RATE_WINDOW_MS,
  rateKey,
  revokedRunMessage,
  RUNNER_RATE_LIMITS,
  type RunnerRateKind,
  type RunnerServes,
  servesOf,
} from '../lib/runner-types.js';

/** What a run's lease opens: that run, from the runner it was sent to. */
export interface LeaseContext {
  runId: string;
  runnerId: string;
  runnerName: string;
  workspaceId: string;
  kind: 'chat' | 'task';
  taskId: string | null;
  /** The run's last event is stored: it takes nothing more. */
  ended: boolean;
  /** The run went to its person's own Mac (contracts/remote-runners.md, "A person's Mac"). */
  mac: boolean;
}

/** A runner as a source sees it. */
export interface SourceRunner {
  id: string;
  name: string;
  online: boolean;
  revoked: boolean;
}

const ACTIVE = ['queued', 'running', 'waiting_approval'];
const UUID_ITEM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_ITEM = /^[a-z0-9][a-z0-9_.:-]{0,63}$/i;

/** A runner's kind: `runners.kind`, or for a row from before it a workspace runner without a person and a Mac with one. */
export function kindOf(runner: Pick<Runner, 'kind' | 'personalUserId'>): 'workspace' | 'mac' | 'server' {
  return runner.kind ?? (runner.personalUserId ? 'mac' : 'workspace');
}

/** Rows from `UPDATE … RETURNING`: node-postgres answers them as [rows, count]. */
function returned<T>(result: unknown[]): T[] {
  return Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]);
}

/**
 * Remote runners (contracts/remote-runners.md): owners and admins create, rename and revoke them;
 * the runners authenticate with their tokens, send heartbeats and claim the runs sent to them.
 * Tokens and leases are stored as their SHA-256 only.
 *
 * A person's own Mac ("A person's Mac") is a runner with a person: only they list, make, change
 * and turn it off, and only their own task and chat runs reach it (RunnerTargetsService.mac).
 */
@Injectable()
export class RunnersService {
  private readonly logger = new Logger(RunnersService.name);

  constructor(
    @InjectRepository(Runner) private readonly runners: Repository<Runner>,
    @InjectRepository(RunnerLease) private readonly leases: Repository<RunnerLease>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly redis: RedisService,
    private readonly releases: RunnerReleasesService,
  ) {}

  // --- managing them -------------------------------------------------------------------------

  /** The workspace's runners: never anyone's Mac. */
  async list(actor: Actor, workspaceId: string): Promise<RunnerDto[]> {
    await this.access.requireAdmin(actor, workspaceId, "see the workspace's runners");
    const rows = await this.runners.find({
      where: { workspaceId, revokedAt: IsNull(), personalUserId: IsNull() },
      relations: { creator: true },
      order: { name: 'ASC' },
    });
    return this.toDtos(rows);
  }

  async create(actor: Actor, workspaceId: string, name: string): Promise<CreatedRunnerDto> {
    await this.access.requireAdmin(actor, workspaceId, 'add runners');
    const count = await this.runners.countBy({ workspaceId, revokedAt: IsNull(), personalUserId: IsNull() });
    if (count >= MAX_RUNNERS) throw invalid(`A workspace can have ${MAX_RUNNERS} runners. Remove one first.`);
    await this.assertNameFree(workspaceId, name);
    const minted = mintToken(RUNNER_TOKEN_PREFIX);
    const saved = await this.runners.save(
      this.runners.create({ workspaceId, name, tokenHash: minted.hash, tokenStart: minted.start, createdBy: actor.userId, serves: {} }),
    );
    saved.creator = { id: actor.userId, name: actor.name, email: actor.email } as Runner['creator'];
    const [dto] = await this.toDtos([saved]);
    return { ...dto!, token: minted.token };
  }

  // --- a person's own Macs (contracts/remote-runners.md, "A person's Mac") -------------------

  /** The caller's own Macs in the workspace, by name. Any member, signed in. */
  async listMine(actor: Actor, workspaceId: string): Promise<RunnerDto[]> {
    if (actor.apiKey) throw forbidden(MACS_NEED_THE_APP);
    await this.access.membership(actor, workspaceId);
    const rows = await this.runners.find({
      where: { workspaceId, personalUserId: actor.userId, revokedAt: IsNull() },
      relations: { creator: true, person: true },
      order: { name: 'ASC' },
    });
    return this.toDtos(rows);
  }

  /**
   * A token for one of the caller's Macs, shown once. A Mac of theirs with the same name is
   * turned off first: the app on a Mac that was set up again replaces its old token.
   */
  async createMine(actor: Actor, workspaceId: string, name: string): Promise<CreatedRunnerDto> {
    if (actor.apiKey) throw forbidden(MACS_NEED_THE_APP);
    await this.access.membership(actor, workspaceId);
    const same: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runners" WHERE "workspace_id" = $1 AND "personal_user_id" = $2 AND lower("name") = lower($3) AND "revoked_at" IS NULL AND COALESCE("kind", 'mac') = 'mac'`,
      [workspaceId, actor.userId, name],
    );
    for (const row of same) await this.turnOff(row.id, actor.userId);
    const count = await this.runners.count({ where: [{ workspaceId, personalUserId: actor.userId, revokedAt: IsNull(), kind: 'mac' }, { workspaceId, personalUserId: actor.userId, revokedAt: IsNull(), kind: IsNull() }] });
    if (count >= MAX_MACS) throw invalid(`You can have ${MAX_MACS} Macs in a workspace. Turn Run my tasks on this Mac off on one of them first.`);
    const minted = mintToken(RUNNER_TOKEN_PREFIX);
    const saved = await this.runners.save(
      this.runners.create({
        workspaceId,
        name,
        tokenHash: minted.hash,
        tokenStart: minted.start,
        createdBy: actor.userId,
        personalUserId: actor.userId,
        kind: 'mac',
        whenAway: DEFAULT_WHEN_AWAY,
        keepAwake: DEFAULT_KEEP_AWAKE,
        serves: {},
      }),
    );
    const person = { id: actor.userId, name: actor.name, email: actor.email } as Runner['creator'];
    saved.creator = person;
    saved.person = person;
    const [dto] = await this.toDtos([saved]);
    return { ...dto!, token: minted.token };
  }

  /** Renames a runner, or sets a Mac's "If this Mac sleeps" (`whenAway`). */
  async update(actor: Actor, runnerId: string, body: UpdateRunnerDto): Promise<RunnerDto> {
    const runner = await this.managed(actor, runnerId);
    if (body.name === undefined && body.whenAway === undefined && body.keepAwake === undefined && body.members === undefined) throw invalid('Send name, whenAway, keepAwake or members.');
    if (body.keepAwake !== undefined && kindOf(runner) !== 'mac') throw invalid("keepAwake is a Mac's setting: this runner has none.");
    if (body.whenAway !== undefined && kindOf(runner) !== 'mac') throw invalid("whenAway is a Mac's setting: a workspace runner has none.");
    if (body.members !== undefined && kindOf(runner) !== 'workspace') throw invalid('members is a team server\'s setting.');
    const changes: Partial<Pick<Runner, 'name' | 'whenAway' | 'keepAwake' | 'members'>> = {};
    if (body.members !== undefined) changes.members = body.members;
    if (body.keepAwake !== undefined) changes.keepAwake = body.keepAwake;
    if (body.name !== undefined) {
      if (body.name.toLowerCase() !== runner.name.toLowerCase()) await this.assertNameFree(runner.workspaceId, body.name, runner.id, runner.personalUserId);
      changes.name = body.name;
    }
    if (body.whenAway !== undefined) changes.whenAway = body.whenAway;
    await this.dataSource.transaction(async (tx) => {
      const held = await tx.findOne(Runner, { where: { id: runner.id, revokedAt: IsNull() }, lock: { mode: 'pessimistic_write' } });
      if (!held) throw notFound('Runner not found.');
      if (switchedOn(held.members, body.members ?? held.members)) requireSignedIn(actor);
      await tx.update(Runner, { id: runner.id }, changes);
    });
    Object.assign(runner, changes);
    const [dto] = await this.toDtos([runner]);
    return dto!;
  }

  /**
   * Revokes a runner: its token stops working, a poll waiting on it answers 401, its open runs end,
   * and the sources it served become unreachable until they get another runner or a connection.
   * A Mac is turned off the same way, with its own words for its runs.
   */
  async revoke(actor: Actor, runnerId: string): Promise<void> {
    const runner = await this.managed(actor, runnerId);
    if (runner.personalUserId) return this.turnOff(runner.id, actor.userId);
    const revoked = await this.runners.update({ id: runner.id, revokedAt: IsNull() }, { revokedAt: () => 'now()', revokedBy: actor.userId });
    if (!revoked.affected) return;
    await this.endRunsOf(runner.id, revokedRunMessage(runner.name));
    const message = `The runner ${runner.name} was removed. Give this source another runner or a connection.`;
    await this.dataSource.query(
      `UPDATE "sources" SET "status" = 'unreachable', "updated_at" = now(),
         "last_check" = jsonb_build_object('status', 'unreachable', 'message', $2::text, 'problems', jsonb_build_array($2::text), 'warnings', '[]'::jsonb, 'serverVersion', NULL, 'tables', COALESCE(jsonb_array_length("catalog"->'tables'), 0))
       WHERE "runner_id" = $1`,
      [runner.id, message],
    );
  }

  /** Turns a Mac off: its token stops working, a poll waiting on it answers 401, and its open runs end. */
  private async turnOff(runnerId: string, by: string): Promise<void> {
    const rows = returned<{ name: string; kind: string | null }>(
      await this.dataSource.query(`UPDATE "runners" SET "revoked_at" = now(), "revoked_by" = $2 WHERE "id" = $1 AND "revoked_at" IS NULL RETURNING "name", "kind"`, [
        runnerId,
        by,
      ]),
    );
    if (rows[0]) await this.endRunsOf(runnerId, rows[0].kind === 'server' ? serverRemovedMessage(rows[0].name) : macTurnedOffMessage(rows[0].name));
  }

  /** Wakes a revoked runner's poll (it answers 401) and ends its open runs with `message`. */
  private async endRunsOf(runnerId: string, message: string): Promise<void> {
    await this.inbox(runnerId, { type: 'revoked' }).catch((error: unknown) => this.logger.warn(`Runner ${runnerId}: could not wake its poll: ${String(error)}`));
    const runs: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "runner_id" = $1 AND "finished_at" IS NULL AND "status" IN ('queued', 'running', 'waiting_approval', 'stopped')`,
      [runnerId],
    );
    for (const run of runs) await this.failRun(run.id, message);
  }

  private async managed(actor: Actor, runnerId: string): Promise<Runner> {
    const missing = notFound('Runner not found.');
    if (!isUuid(runnerId)) throw missing;
    const runner = await this.runners.findOne({ where: { id: runnerId, revokedAt: IsNull() }, relations: { creator: true, person: true } });
    if (!runner) throw missing;
    // A Mac is its person's alone: anyone else, owners and admins included, learns nothing of it.
    if (runner.personalUserId) {
      if (runner.personalUserId !== actor.userId) throw missing;
      if (actor.apiKey) throw forbidden(MACS_NEED_THE_APP);
      await this.access.membership(actor, runner.workspaceId).catch(() => {
        throw missing;
      });
      return runner;
    }
    await this.access.requireAdmin(actor, runner.workspaceId, 'manage runners').catch((error: unknown) => {
      // Someone outside the workspace learns nothing about its runners.
      if (error instanceof Error && 'code' in error && (error as { code?: string }).code === 'not_found') throw missing;
      throw error;
    });
    return runner;
  }

  /** Names are unique among the workspace's runners, and among one person's Macs, regardless of case. */
  private async assertNameFree(workspaceId: string, name: string, exceptId?: string, personalUserId: string | null = null): Promise<void> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runners" WHERE "workspace_id" = $1 AND lower("name") = lower($2) AND "revoked_at" IS NULL AND ($3::uuid IS NULL OR "id" <> $3::uuid)
         AND "personal_user_id" IS NOT DISTINCT FROM $4::uuid`,
      [workspaceId, name, exceptId ?? null, personalUserId],
    );
    if (rows.length) throw conflict(personalUserId ? `One of your Macs is named ${name} already.` : `A runner named ${name} is in this workspace already.`);
  }

  private async toDtos(rows: Runner[]): Promise<RunnerDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const counts: Array<{ runner_id: string; count: number }> = await this.dataSource.query(
      `SELECT "runner_id", count(*)::int AS "count" FROM "runs" WHERE "runner_id" = ANY($1::uuid[]) AND "status" = ANY($2::text[]) AND "finished_at" IS NULL GROUP BY "runner_id"`,
      [ids, ACTIVE],
    );
    const sources: Array<{ id: string; name: string; runner_id: string }> = await this.dataSource.query(
      `SELECT "id", "name", "runner_id" FROM "sources" WHERE "runner_id" = ANY($1::uuid[]) ORDER BY "name"`,
      [ids],
    );
    const active = new Map(counts.map((row) => [row.runner_id, row.count]));
    return rows.map((row) => {
      const serves = servesOf(row.serves);
      const reported = new Set(serves.sources);
      return {
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        tokenStart: row.tokenStart,
        status: isOnline(row.lastSeenAt) ? 'online' : 'offline',
        lastSeenAt: row.lastSeenAt,
        version: row.version,
        serves: {
          agents: serves.agents,
          models: serves.models,
          sandbox: serves.sandbox,
          sources: sources.filter((source) => source.runner_id === row.id && reported.has(source.id)).map(({ id, name }) => ({ id, name })),
        },
        activeRuns: active.get(row.id) ?? 0,
        createdBy: row.createdBy ? { userId: row.createdBy, name: row.creator ? displayName(row.creator) : 'Former member' } : null,
        createdAt: row.createdAt,
        person: row.personalUserId ? { userId: row.personalUserId, name: row.person ? displayName(row.person) : 'Former member' } : null,
        whenAway: kindOf(row) === 'mac' ? (row.whenAway ?? DEFAULT_WHEN_AWAY) : null,
        accounts: row.personalUserId ? macAccountsOf(row.serves) : null,
        claudeCode: row.personalUserId ? claudeCodeOf(row.serves) : null,
        kind: kindOf(row),
        members: kindOf(row) === 'workspace' && row.members === true,
        keepAwake: keepAwakeOf(kindOf(row), row.keepAwake),
        needsUpdate: belowMinVersion(row.version, this.releases.known()?.minVersion),
        health: kindOf(row) === 'mac' ? null : ((row.serves as RunnerServes | null)?.health ?? null) as Record<string, unknown> | null,
        state: kindOf(row) === 'mac' ? ((row.serves as RunnerServes | null)?.state ?? null) : null,
      };
    });
  }

  // --- the runner's own calls ----------------------------------------------------------------

  /**
   * The runner a token belongs to: 401 when it is unknown or revoked, and for a Mac whose person
   * is no longer a member of its workspace.
   */
  async authenticate(token: string): Promise<Runner> {
    const runner = await this.runners.findOneBy({ tokenHash: hashToken(token) });
    if (!runner || runner.revokedAt) throw unauthorized('This runner token is not valid. It may have been revoked.');
    if (runner.personalUserId && !(await this.access.isMember(runner.workspaceId, runner.personalUserId))) {
      throw unauthorized('This runner token is not valid: its person is no longer a member of the workspace.');
    }
    return runner;
  }

  /**
   * Counts a call of the runner's against its limit for the minute (RUNNER_RATE_LIMITS): `429` past
   * it. A runner carries on uncounted while Redis is away, as run tokens do.
   */
  async limit(runnerId: string, kind: RunnerRateKind): Promise<void> {
    const key = rateKey(runnerId, kind, Math.floor(Date.now() / RATE_WINDOW_MS));
    let count: number;
    try {
      const results = await this.redis.client.multi().incr(key).pexpire(key, RATE_WINDOW_MS).exec();
      count = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      this.logger.warn(`Could not count a call of runner ${runnerId}: ${String(error)}`);
      return;
    }
    if (count > RUNNER_RATE_LIMITS[kind]) {
      throw rateLimited(`This runner made more than ${RUNNER_RATE_LIMITS[kind]} ${kind} calls this minute. Try again in a minute.`);
    }
  }

  /** Marks the runner online: it sent a heartbeat or polled. */
  async touch(runnerId: string): Promise<void> {
    await this.runners.update({ id: runnerId }, { lastSeenAt: () => 'now()' });
  }

  /**
   * Records what the runner can do, and ends the runs it claimed more than 30 seconds ago that it
   * no longer holds: it restarted without its record, or never got a claim's answer. A Mac runs
   * its person's own agents (MAC_AGENTS) and nothing else: no keys, no sandbox, no sources. Its
   * agents' accounts are kept as their CLIs report them, never a credential.
   */
  async heartbeat(runner: Runner, body: HeartbeatDto): Promise<HeartbeatAnswer> {
    const agents = cleanList(body.agents, 50, ID_ITEM);
    const macAgents = agents.filter((agent) => MAC_HARNESSES.includes(agent));
    const kind = kindOf(runner);
    // A server keeps its person's sign-ins as their CLIs report them, and its health; no keys, no sources (contracts/run-locations.md, "Two kinds").
    const serverAgents = agents.filter((agent) => SERVER_HARNESSES.includes(agent));
    const serves =
      kind === 'mac'
        ? {
            agents: macAgents,
            models: [],
            sandbox: false,
            sources: [],
            accounts: cleanMacAccounts(body.accounts, body.claudeCode, macAgents),
            state: cleanMacState(body.state),
            power: cleanPower(body.power),
            repoRuns: cleanList(body.repoRuns, 100, UUID_ITEM).map((id) => id.toLowerCase()),
          }
        : kind === 'server'
          ? { agents: serverAgents, models: [], sandbox: body.sandbox === true, sources: [], accounts: cleanMacAccounts(body.accounts, null, serverAgents), health: cleanHealth(body.health), view: body.view === true, sessions: body.sessions === true }
          : {
              agents,
              models: cleanList(body.models, 20, ID_ITEM),
              sandbox: body.sandbox === true,
              sources: cleanList(body.sources, 500, UUID_ITEM).map((id) => id.toLowerCase()),
              health: cleanHealth(body.health),
              view: body.view === true,
              sessions: body.sessions === true,
            };
    await this.runners.update({ id: runner.id }, { lastSeenAt: () => 'now()', version: body.version || null, serves });
    const holds = cleanList(body.runs, 1_000, UUID_ITEM).map((id) => id.toLowerCase());
    const lost: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "runner_id" = $1 AND "finished_at" IS NULL AND "claimed_at" IS NOT NULL
         AND "claimed_at" < now() - make_interval(secs => $2) AND "status" IN ('queued', 'running', 'waiting_approval', 'stopped')
         AND NOT ("id" = ANY($3::uuid[]))`,
      [runner.id, LOST_RUN_SECONDS, holds],
    );
    for (const run of lost) {
      this.logger.warn(`Run ${run.id}: the runner ${runner.id} no longer holds it`);
      await this.failRun(run.id, runner.personalUserId ? macLostRunMessage(runner.name) : lostRunMessage(runner.name));
    }
    return { runner: { id: runner.id, name: runner.name, workspaceId: runner.workspaceId }, heartbeatSeconds: HEARTBEAT_SECONDS, ...(this.releases.known() ?? {}) };
  }

  /**
   * Claims a queued run sent to this runner, once, and mints its lease. 404 for another runner's
   * run; 409 once it was claimed, stopped or ended. A lead woken from waiting for the agents it
   * started is queued again and claimed again (contracts/remote-runners.md, "The channel"): its new
   * lease replaces the one its last turn had, which stops working.
   */
  async claim(runner: Runner, runId: string): Promise<ClaimAnswer> {
    const missing = notFound('Run not found.');
    if (!isUuid(runId)) throw missing;
    const minted = mintToken(RUN_LEASE_PREFIX);
    const claimed = await this.dataSource.transaction(async (tx) => {
      const rows: Array<{ id: string }> = await tx.query(
        `UPDATE "runs" SET "claimed_at" = now() WHERE "id" = $1 AND "runner_id" = $2 AND "status" = 'queued' AND "claimed_at" IS NULL AND "finished_at" IS NULL RETURNING "id"`,
        [runId, runner.id],
      );
      const updated = returned<{ id: string }>(rows);
      if (!updated.length) return false;
      await tx.query(
        `INSERT INTO "runner_leases" ("run_id", "runner_id", "token_hash") VALUES ($1, $2, $3)
         ON CONFLICT ("run_id") DO UPDATE SET "runner_id" = EXCLUDED."runner_id", "token_hash" = EXCLUDED."token_hash", "created_at" = now()`,
        [runId, runner.id, minted.hash],
      );
      return true;
    });
    if (!claimed) {
      const exists = await this.dataSource.query(
        `SELECT 1 FROM "runs" r WHERE r."id" = $1 AND (r."runner_id" = $2 OR EXISTS (SELECT 1 FROM "run_placements" p WHERE p."run_id" = r."id" AND p."fallback"->'from'->>'where' LIKE '%:' || $2::text))`,
        [runId, runner.id],
      );
      if (!exists.length) throw missing;
      throw conflict('This run was claimed already, stopped or ended.');
    }
    return { runId, lease: minted.token };
  }

  /**
   * What a lease opens: its own run only (404 for another run's id), until the run's last event is
   * stored, and not once its runner is revoked (401).
   */
  async authenticateLease(token: string, runId: string): Promise<LeaseContext> {
    const rows: Array<{
      run_id: string;
      runner_id: string;
      runner_name: string;
      revoked_at: Date | null;
      personal_user_id: string | null;
      workspace_id: string;
      kind: 'chat' | 'task';
      task_id: string | null;
      finished_at: Date | null;
    }> = await this.dataSource.query(
      `SELECT l."run_id", l."runner_id", n."name" AS "runner_name", n."revoked_at", n."personal_user_id", r."workspace_id", r."kind", r."task_id", r."finished_at"
       FROM "runner_leases" l JOIN "runners" n ON n."id" = l."runner_id" JOIN "runs" r ON r."id" = l."run_id"
       WHERE l."token_hash" = $1 AND r."runner_id" = l."runner_id"`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (!row || row.revoked_at) throw unauthorized('This run lease is not valid. Its runner may have been revoked.');
    if (!isUuid(runId) || row.run_id.toLowerCase() !== runId.toLowerCase()) throw notFound('Run not found.');
    return {
      runId: row.run_id,
      runnerId: row.runner_id,
      runnerName: row.runner_name,
      workspaceId: row.workspace_id,
      kind: row.kind,
      taskId: row.task_id,
      ended: row.finished_at !== null,
      mac: row.personal_user_id !== null,
    };
  }

  // --- for runs and sources ------------------------------------------------------------------

  /** A runner of the workspace that isn't revoked, or null. Never a person's Mac. */
  async inWorkspace(workspaceId: string, runnerId: string): Promise<Runner | null> {
    if (!isUuid(runnerId)) return null;
    return this.runners.findOneBy({ id: runnerId, workspaceId, revokedAt: IsNull(), personalUserId: IsNull() });
  }

  /** One of this person's own servers in the workspace that isn't removed, or null (contracts/run-locations.md, "Two kinds"). */
  async serverOf(workspaceId: string, runnerId: string, userId: string): Promise<Runner | null> {
    if (!isUuid(runnerId)) return null;
    return this.runners.findOneBy({ id: runnerId, workspaceId, revokedAt: IsNull(), personalUserId: userId, kind: 'server' });
  }

  /** One of this person's Macs in the workspace that isn't turned off, or null. Never a workspace runner. */
  async macOf(workspaceId: string, runnerId: string, userId: string): Promise<Runner | null> {
    if (!isUuid(runnerId)) return null;
    return this.runners.findOne({ where: [{ id: runnerId, workspaceId, revokedAt: IsNull(), personalUserId: userId, kind: 'mac' }, { id: runnerId, workspaceId, revokedAt: IsNull(), personalUserId: userId, kind: IsNull() }] });
  }

  /** The runners of these ids, as sources show them. */
  async forSources(runnerIds: string[]): Promise<Map<string, SourceRunner>> {
    const ids = [...new Set(runnerIds.filter(isUuid))];
    const rows = ids.length ? await this.runners.findBy({ id: In(ids) }) : [];
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, online: isOnline(row.lastSeenAt), revoked: row.revokedAt !== null }]));
  }

  /** Puts an item in a runner's inbox, which its work poll reads. */
  async inbox(runnerId: string, item: InboxItem): Promise<void> {
    const key = inboxKey(runnerId);
    await this.redis.client
      .multi()
      .xadd(key, 'MAXLEN', '~', INBOX_MAX_LENGTH, '*', 'item', JSON.stringify(item))
      .expire(key, INBOX_TTL_SECONDS)
      .exec();
  }

  /** Ends a run with `run.failed`, in the run's own stream, so it is stored in order. */
  async failRun(runId: string, error: string): Promise<void> {
    await this.redis.client.xadd(RUN_EVENTS_STREAM, 'MAXLEN', '~', 100_000, '*', 'runId', runId, 'type', 'run.failed', 'data', JSON.stringify({ error }));
  }
}
