import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, rateLimited } from '../../common/lib/errors.js';
import { clientKey } from '../../common/lib/client-address.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { kindOffMessage } from '../../run-locations/lib/places.js';
import { RunLocationSettingsService } from '../../run-locations/services/run-location-settings.service.js';
import { mintToken, RUNNER_TOKEN_PREFIX } from '../../runners/lib/runner-tokens.js';
import { MAX_MACS, MAX_RUNNERS } from '../../runners/lib/runner-types.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ApproveDeviceCodeDto, AskDeviceCodeDto, DeviceCodeAnswer, DeviceCodeRequestDto, DeviceTokenAnswer } from '../dto/runner-codes.dto.js';
import {
  ASKS_PER_MINUTE,
  CODE_ANSWERED,
  DEVICE_CODE_TTL_SECONDS,
  DEVICE_CODES_OFF,
  type DeviceCodeKind,
  type DeviceCodeStatus,
  formatUserCode,
  FROM_A_BROWSER,
  hashCode,
  isDeviceCode,
  newDeviceCode,
  newUserCode,
  normalizeUserCode,
  POLL_INTERVAL_SECONDS,
  pollAnswer,
  RATE_WINDOW_MS,
  rateKey,
  SLOW_DOWN_SECONDS,
  TEAM_SERVERS_FOR_ADMINS,
  type TokenError,
  TOKEN_ERROR_MESSAGES,
  TRIES_PER_MINUTE,
  UNKNOWN_CODE,
  verificationUris,
  deviceCodesOn,
} from '../lib/device-codes.js';

interface CodeRow {
  id: string;
  name: string;
  os: string;
  arch: string;
  version: string;
  asked_from: string | null;
  asked_at: Date;
  expires_at: Date;
  status: DeviceCodeStatus;
  interval_seconds: number;
  last_polled_at: Date | null;
  answered_by: string | null;
  workspace_id: string | null;
  kind: DeviceCodeKind | null;
  runner_name: string | null;
}

const COLUMNS = `"id", "name", "os", "arch", "version", "asked_from", "asked_at", "expires_at", "status", "interval_seconds", "last_polled_at", "answered_by", "workspace_id", "kind", "runner_name"`;

/** Rows from `UPDATE … RETURNING`: node-postgres answers them as [rows, count]. */
function returned<T>(result: unknown[]): T[] {
  return Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]);
}

const tokenError = (code: TokenError) => new AppError(code, TOKEN_ERROR_MESSAGES[code], 400);

/**
 * Signing a runner in with a code (contracts/run-locations.md, "Signing the runner in: a code"; a
 * security change the founder approved on 2026-11-28). The runner asks for a code without a sign-in
 * (10 a minute per address), a person who is signed in in a browser looks it up and approves it for
 * themselves ("Just me": a personal server) or, as an owner or admin, for the workspace (a team
 * server), and the runner fetches its token once. Both codes live 10 minutes, work once, and are
 * stored as their SHA-256 only. A person may try 5 codes a minute. The runner token is made only
 * when the runner fetches it, so it never exists anywhere else.
 */
@Injectable()
export class RunnerCodesService {
  private readonly logger = new Logger(RunnerCodesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() private readonly env: Env,
    private readonly redis: RedisService,
    private readonly access: WorkspaceAccessService,
    private readonly runners: RunnersService,
    private readonly locationSettings: RunLocationSettingsService,
  ) {}

  // --- the runner -----------------------------------------------------------------------------

  /** A new pair of codes for a runner that asks. No sign-in; 10 a minute per address. */
  async ask(body: AskDeviceCodeDto, address: string | null): Promise<DeviceCodeAnswer> {
    this.requireOn();
    await this.count('ask', clientKey(address), ASKS_PER_MINUTE, `More than ${ASKS_PER_MINUTE} sign-in codes were asked for from this address this minute. Try again in a minute.`);
    const device = newDeviceCode();
    for (let attempt = 0; ; attempt++) {
      const userCode = newUserCode();
      try {
        await this.dataSource.query(
          `INSERT INTO "runner_device_codes" ("device_code_hash", "user_code_hash", "name", "os", "arch", "version", "asked_from", "expires_at", "interval_seconds")
           VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8), $9)`,
          [device.hash, hashCode(userCode), body.name, body.os, body.arch, body.version, address, DEVICE_CODE_TTL_SECONDS, POLL_INTERVAL_SECONDS],
        );
        return {
          deviceCode: device.token,
          userCode: formatUserCode(userCode),
          ...verificationUris(this.env.WEB_URL, userCode),
          expiresIn: DEVICE_CODE_TTL_SECONDS,
          interval: POLL_INTERVAL_SECONDS,
        };
      } catch (error) {
        // A user code still alive with the same letters (about one in 25 billion): pick again.
        if (attempt >= 4 || (error as { code?: string }).code !== '23505') throw error;
      }
    }
  }

  /**
   * The runner's poll: its token once after an approval (the runner is made then), else
   * `authorization_pending`, `slow_down` (sooner than `interval`), `expired_token` or `access_denied`.
   */
  async token(deviceCode: string): Promise<DeviceTokenAnswer> {
    this.requireOn();
    if (!isDeviceCode(deviceCode)) throw tokenError('expired_token');
    const rows: CodeRow[] = await this.dataSource.query(`SELECT ${COLUMNS} FROM "runner_device_codes" WHERE "device_code_hash" = $1`, [hashCode(deviceCode)]);
    const row = rows[0];
    if (!row) throw tokenError('expired_token');
    const answer = pollAnswer({ status: row.status, expiresAt: row.expires_at, lastPolledAt: row.last_polled_at, intervalSeconds: row.interval_seconds }, Date.now());
    if (answer === 'slow_down') {
      await this.dataSource.query(`UPDATE "runner_device_codes" SET "interval_seconds" = "interval_seconds" + $2, "last_polled_at" = now() WHERE "id" = $1`, [row.id, SLOW_DOWN_SECONDS]);
      throw tokenError('slow_down');
    }
    if (answer !== 'token') {
      if (answer === 'authorization_pending') await this.dataSource.query(`UPDATE "runner_device_codes" SET "last_polled_at" = now() WHERE "id" = $1`, [row.id]);
      throw tokenError(answer);
    }
    return this.exchange(row);
  }

  /** Makes the runner and its token, once: the code is used in the same step. */
  private async exchange(row: CodeRow): Promise<DeviceTokenAnswer> {
    const workspaceId = row.workspace_id!;
    const kind = row.kind!;
    const name = row.runner_name ?? row.name;
    // The approver may have left, or stopped being an owner or admin, in these minutes.
    const role = await this.roleOf(workspaceId, row.answered_by);
    if (!role || (kind === 'workspace' && role === 'member')) {
      await this.dataSource.query(`UPDATE "runner_device_codes" SET "status" = 'denied' WHERE "id" = $1`, [row.id]);
      throw tokenError('access_denied');
    }
    const minted = mintToken(RUNNER_TOKEN_PREFIX);
    const runnerId = await this.dataSource.transaction(async (tx) => {
      const used = returned<{ id: string }>(
        await tx.query(`UPDATE "runner_device_codes" SET "status" = 'used', "last_polled_at" = now() WHERE "id" = $1 AND "status" = 'approved' AND "expires_at" > now() RETURNING "id"`, [row.id]),
      );
      if (!used.length) return null;
      const made = returned<{ id: string }>(
        await tx.query(
          `INSERT INTO "runners" ("workspace_id", "name", "token_hash", "token_start", "created_by", "personal_user_id", "kind", "serves")
           VALUES ($1, $2, $3, $4, $5, $6, $7, '{}') RETURNING "id"`,
          [workspaceId, name, minted.hash, minted.start, row.answered_by, kind === 'server' ? row.answered_by : null, kind],
        ),
      );
      await tx.query(`UPDATE "runner_device_codes" SET "runner_id" = $2 WHERE "id" = $1`, [row.id, made[0]!.id]);
      return made[0]!.id;
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === '23505') throw conflict(`A runner named ${name} is in this workspace already. Start the sign-in again with another name.`);
      throw error;
    });
    // A personal server joins its person's run order before Otterflo cloud the next time the order is read.
    if (!runnerId) throw tokenError('expired_token');
    const workspace: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return { token: minted.token, runner: { id: runnerId, workspaceId, workspace: { id: workspaceId, name: workspace[0]?.name ?? '' }, name, kind } };
  }

  // --- the person at /runner ------------------------------------------------------------------

  /** What asked, for the page. A browser session; 404 for an unknown or expired code. */
  async describe(actor: Actor, userCode: string): Promise<DeviceCodeRequestDto> {
    this.requireOn();
    this.requireBrowser(actor);
    const row = await this.find(actor, userCode);
    return {
      name: row.name,
      os: row.os,
      arch: row.arch,
      version: row.version,
      askedAt: row.asked_at.toISOString(),
      askedFrom: row.asked_from,
      expiresAt: row.expires_at.toISOString(),
      status: row.status === 'used' ? 'approved' : row.status,
    };
  }

  /**
   * Approves a code, in a browser session only: `server` (Just me) while the workspace allows
   * personal servers, `workspace` (a team server) for owners and admins. `409` once it was answered.
   */
  async approve(actor: Actor, userCode: string, body: ApproveDeviceCodeDto): Promise<void> {
    this.requireOn();
    this.requireBrowser(actor);
    const row = await this.find(actor, userCode);
    if (row.status !== 'pending') throw conflict(CODE_ANSWERED);
    const { workspace, role } = await this.access.membership(actor, body.workspaceId);
    const name = body.name.trim();
    if (body.kind === 'workspace') {
      if (role === 'member') throw forbidden(TEAM_SERVERS_FOR_ADMINS);
      await this.workspaceNameFree(workspace.id, name);
    } else {
      const settings = await this.locationSettings.of(workspace.id);
      if (!settings.allow.server) throw forbidden(kindOffMessage(workspace.name, 'server'));
      await this.personalNameFree(actor, workspace.id, name);
    }
    const answered = returned<{ id: string }>(
      await this.dataSource.query(
        `UPDATE "runner_device_codes" SET "status" = 'approved', "answered_by" = $2, "answered_at" = now(), "workspace_id" = $3, "kind" = $4, "runner_name" = $5
         WHERE "id" = $1 AND "status" = 'pending' AND "expires_at" > now() RETURNING "id"`,
        [row.id, actor.userId, workspace.id, body.kind, name],
      ),
    );
    if (!answered.length) throw conflict(CODE_ANSWERED);
  }

  /** Denies a code: any person signed in who has it. `409` once it was answered. */
  async deny(actor: Actor, userCode: string): Promise<void> {
    this.requireOn();
    if (actor.apiKey || actor.run) throw forbidden(FROM_A_BROWSER);
    const row = await this.find(actor, userCode);
    const denied = returned<{ id: string }>(
      await this.dataSource.query(
        `UPDATE "runner_device_codes" SET "status" = 'denied', "answered_by" = $2, "answered_at" = now() WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`,
        [row.id, actor.userId],
      ),
    );
    if (!denied.length) throw conflict(CODE_ANSWERED);
  }

  // --- checks ---------------------------------------------------------------------------------

  private requireOn(): void {
    if (!deviceCodesOn()) throw notFound(DEVICE_CODES_OFF);
  }

  /** A person in a browser: not an API key, not an agent's run token, not the desktop app's bearer session. */
  private requireBrowser(actor: Actor): void {
    if (actor.apiKey || actor.run || actor.desktop) throw forbidden(FROM_A_BROWSER);
  }

  /** The live code a person typed: each different code they try counts, 5 a minute. */
  private async find(actor: Actor, typed: string): Promise<CodeRow> {
    const code = normalizeUserCode(typed);
    if (!code) throw notFound(UNKNOWN_CODE);
    await this.countTry(actor.userId, code);
    const rows: CodeRow[] = await this.dataSource.query(`SELECT ${COLUMNS} FROM "runner_device_codes" WHERE "user_code_hash" = $1 AND "expires_at" > now() AND "status" <> 'used'`, [
      hashCode(code),
    ]);
    const row = rows[0];
    if (!row) throw notFound(UNKNOWN_CODE);
    return row;
  }

  private async workspaceNameFree(workspaceId: string, name: string): Promise<void> {
    const rows: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS "count", bool_or(lower("name") = lower($2)) AS "taken" FROM "runners" WHERE "workspace_id" = $1 AND "revoked_at" IS NULL AND "personal_user_id" IS NULL`,
      [workspaceId, name],
    );
    const row = rows[0] as { count: number; taken: boolean | null } | undefined;
    if (row?.taken) throw conflict(`A runner named ${name} is in this workspace already.`);
    if ((row?.count ?? 0) >= MAX_RUNNERS) throw invalid(`A workspace can have ${MAX_RUNNERS} runners. Remove one first.`);
  }

  /**
   * A person's servers and Macs share names. A server of theirs with the same name is turned off
   * first: the server set up again replaces its old token. A Mac with that name is a clash.
   */
  private async personalNameFree(actor: Actor, workspaceId: string, name: string): Promise<void> {
    const rows: Array<{ id: string; kind: string; same: boolean }> = await this.dataSource.query(
      `SELECT "id", COALESCE("kind", 'mac') AS "kind", lower("name") = lower($3) AS "same" FROM "runners"
       WHERE "workspace_id" = $1 AND "personal_user_id" = $2 AND "revoked_at" IS NULL`,
      [workspaceId, actor.userId, name],
    );
    const same = rows.filter((row) => row.same);
    if (same.some((row) => row.kind !== 'server')) throw conflict(`One of your Macs is named ${name} already. Pick another name for this server.`);
    for (const row of same) await this.runners.revoke(actor, row.id);
    const servers = rows.filter((row) => row.kind === 'server' && !row.same).length;
    if (servers >= MAX_MACS) throw invalid(`You can have ${MAX_MACS} servers in a workspace. Remove one first.`);
  }

  private async roleOf(workspaceId: string, userId: string | null): Promise<'owner' | 'admin' | 'member' | null> {
    if (!userId) return null;
    const rows: Array<{ role: string }> = await this.dataSource.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    const role = rows[0]?.role;
    if (role === undefined) return null;
    return /owner/.test(role) ? 'owner' : /admin/.test(role) ? 'admin' : 'member';
  }

  /** Counts a call in a fixed one-minute window: `429` past `max`. Calls go through uncounted while Redis is away. */
  private async count(kind: 'ask', subject: string, max: number, message: string): Promise<void> {
    const key = rateKey(kind, subject, Math.floor(Date.now() / RATE_WINDOW_MS));
    let count: number;
    try {
      const results = await this.redis.client.multi().incr(key).pexpire(key, RATE_WINDOW_MS).exec();
      count = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      this.logger.warn(`Could not count a sign-in code: ${String(error)}`);
      return;
    }
    if (count > max) throw rateLimited(message);
  }

  /** Each different code a person tries in a minute counts once; the sixth is `429`. */
  private async countTry(userId: string, code: string): Promise<void> {
    const key = rateKey('try', userId, Math.floor(Date.now() / RATE_WINDOW_MS));
    let tried: number;
    try {
      const results = await this.redis.client.multi().sadd(key, hashCode(code)).pexpire(key, RATE_WINDOW_MS).scard(key).exec();
      tried = Number(results?.[2]?.[1] ?? 0);
    } catch (error) {
      this.logger.warn(`Could not count a code tried: ${String(error)}`);
      return;
    }
    if (tried > TRIES_PER_MINUTE) throw rateLimited(`You tried more than ${TRIES_PER_MINUTE} codes this minute. Wait a minute, then enter the code again.`);
  }
}
