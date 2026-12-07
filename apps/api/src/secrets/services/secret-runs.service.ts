import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { readMountEntries } from '../../github/lib/mount-entries.js';
import { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import { applies, covers, narrowest, type RunOrigin, type RunPlaces, type SecretUse, treeUse } from '../lib/secret-rules.js';
import { DEFAULT_SECRETS_ON_SERVERS, type RunServer, type SecretsOnServers, serverRefusal } from '../lib/server-secrets.js';
import { type SecretRow, SecretsService } from './secrets.service.js';
import { runShape } from '../../runs/lib/run-types.js';

/** The built-in agent works through Otterflo's MCP tools only, with no shell to use a secret in. */
const BUILT_IN_HARNESS = 'otterflo';
/** The rule key for secrets in chats (contracts/secrets.md, "Chats"). */
export const USE_SECRET = 'use_secret';

/** An entry of the context's `secrets` (contracts/secrets.md, "API to runner"). Never a value. */
export interface RunSecretRef {
  name: string;
  /** Opaque to the runner: the secret's id. */
  valueRef: string;
  /** A chat run: the runner asks its person first. */
  ask: boolean;
  /** The path it is set for, or null for the whole workspace. */
  scope: string | null;
}

/** `not_on_servers`: the workspace's `secretsOnServers`, or a plan credential on a plan run (`message` says which). */
export type RefusedReason = 'not_allowed' | 'not_approved' | 'unreadable' | 'not_on_servers';

/** `POST /internal/runs/:runId/secrets` and, for a server, `POST /v1/runner/runs/:runId/secrets`. Holds values: never log it. */
export interface RunSecretValues {
  secrets: Array<{ name: string; valueRef: string; value: string }>;
  /** `message`, when there is one, is what the agent's instruction says of it (contracts/run-locations.md, "Secrets on a server"). */
  refused: Array<{ name: string; valueRef: string; reason: RefusedReason; message?: string }>;
}

/** Where a remote run works, for secrets: a person's Mac gets none; a server, as `secretsOnServers` allows. */
type RemotePlace = { kind: 'mac' } | ({ kind: 'server' } & RunServer);

/** How long the values a server's run got are kept in memory, for masking its events again. */
const SENT_TTL_MS = 60_000;

/**
 * Secrets in runs (contracts/secrets.md, "API to runner"): the context's `secrets`, by reference,
 * through RunContextParts; and the values, which the runner fetches right before the agent starts,
 * checked again and recorded in the audit trail.
 */
@Injectable()
export class SecretRunsService implements OnModuleInit {
  private readonly logger = new Logger(SecretRunsService.name);
  private readonly sent = new Map<string, { values: Array<{ name: string; value: string }>; until: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly contextParts: RunContextParts,
    private readonly runsService: RunsService,
    private readonly tasks: TasksService,
    private readonly secrets: SecretsService,
  ) {}

  onModuleInit(): void {
    this.contextParts.set('secrets', (run, options) => this.refsFor(run, options));
  }

  /**
   * The context's `secrets`: what the run may get, and whether its person is asked first. A
   * server's run lists those `secretsOnServers` keeps from it too, unasked, so its instruction
   * names them ("Not given: …"); a Mac's run gets none.
   */
  async refsFor(run: Run, options: { remote: boolean }): Promise<RunSecretRef[]> {
    const place = options.remote || run.runnerId ? await this.remotePlace(run) : null;
    if (place?.kind === 'mac') return [];
    const { use, rows } = await this.resolve(run);
    if (!place) return rows.map((row) => ({ name: row.name, valueRef: row.id, ask: use === 'chats', scope: row.path }));
    const { setting, workspaceName } = await this.serverSetting(run.workspaceId);
    return rows.map((row) => ({
      name: row.name,
      valueRef: row.id,
      ask: use === 'chats' && serverRefusal(row.name, place, setting, workspaceName) === null,
      scope: row.path,
    }));
  }

  /**
   * The values a server's run gets (`POST /v1/runner/runs/:runId/secrets`, with the run's lease),
   * as for any run, but only those `secretsOnServers` lets go to that server; the rest are refused
   * with the reason the agent is told.
   */
  async remoteValues(lease: { runId: string; runnerId: string }, refs: readonly string[]): Promise<RunSecretValues> {
    const run = isUuid(lease.runId) ? await this.runs.findOneBy({ id: lease.runId }) : null;
    if (!run || !run.runnerId || run.runnerId.toLowerCase() !== lease.runnerId.toLowerCase()) throw notFound('Run not found.');
    const place = await this.remotePlace(run);
    if (place.kind === 'mac') throw notFound('Run not found.');
    const { setting, workspaceName } = await this.serverSetting(run.workspaceId);
    return this.give(run, refs, (row) => serverRefusal(row.name, place, setting, workspaceName));
  }

  /**
   * The values a server's run got, for masking its events again (contracts/run-locations.md,
   * "Masked twice"): the secrets recorded as its uses, opened again; kept a minute in memory.
   */
  async sentTo(runId: string): Promise<Array<{ name: string; value: string }>> {
    const cached = this.sent.get(runId);
    if (cached && cached.until > Date.now()) return cached.values;
    const ids: Array<{ secret_id: string }> = await this.db.query(`SELECT DISTINCT "secret_id" FROM "secret_uses" WHERE "run_id" = $1 AND "secret_id" IS NOT NULL`, [runId]);
    const run = ids.length ? await this.runs.findOneBy({ id: runId }) : null;
    const rows = run ? await this.secrets.rows(run.workspaceId, ids.map((id) => id.secret_id)) : [];
    const values = rows.flatMap((row) => {
      const value = this.secrets.open(row);
      return value === null ? [] : [{ name: row.name, value }];
    });
    this.sent.set(runId, { values, until: Date.now() + SENT_TTL_MS });
    if (this.sent.size > 2_000) this.sent.delete(this.sent.keys().next().value!);
    return values;
  }

  /** The workspace's `secretsOnServers` (contracts/run-locations.md, "Secrets on a server"), and its name for the refusals. */
  async serverSetting(workspaceId: string): Promise<{ setting: SecretsOnServers; workspaceName: string }> {
    const rows: Array<{ name: string; secrets_on_servers: SecretsOnServers | null }> = await this.db.query(
      `SELECT w."name", s."secrets_on_servers" FROM "workspaces" w LEFT JOIN "workspace_secret_settings" s ON s."workspace_id" = w."id" WHERE w."id" = $1`,
      [workspaceId],
    );
    return { setting: rows[0]?.secrets_on_servers ?? DEFAULT_SECRETS_ON_SERVERS, workspaceName: rows[0]?.name ?? 'This workspace' };
  }

  /** The remote runner a run went to: a person's Mac, their own server, or a team's server. */
  private async remotePlace(run: Run): Promise<RemotePlace> {
    const rows: Array<{ kind: string | null; personal_user_id: string | null }> = run.runnerId
      ? await this.db.query(`SELECT "kind", "personal_user_id" FROM "runners" WHERE "id" = $1`, [run.runnerId])
      : [];
    const row = rows[0];
    const kind = row?.kind ?? (row?.personal_user_id ? 'mac' : 'workspace');
    if (!row || kind === 'mac') return { kind: 'mac' };
    const personal = kind === 'server';
    // A person's own server runs their own plan; a team server, its own keys unless the run says otherwise.
    return { kind: 'server', personal, plan: personal || !!run.sandbox?.plan };
  }

  /** The values of the refs that still apply to the run, recorded as uses. */
  async values(runId: string, refs: readonly string[]): Promise<RunSecretValues> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    // A remote runner's run gets its values over its own route, with its lease (remoteValues).
    if (!run || run.runnerId) throw notFound('Run not found.');
    return this.give(run, refs, () => null);
  }

  /** The values a run gets: the refs that still apply, but not those `keptOut` names a reason for. */
  private async give(run: Run, refs: readonly string[], keptOut: (row: SecretRow) => string | null): Promise<RunSecretValues> {
    if (run.finishedAt) throw conflict('This run has ended, so it gets no secrets.');
    const member: unknown[] = await this.db.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [run.workspaceId, run.startedBy]);
    if (!member.length) throw forbidden("The person this run works for is no longer a member of this workspace, so it gets no secrets.");

    const { use, rows } = await this.resolve(run);
    const allowed = new Map(rows.map((row) => [row.id, row]));
    const asked = [...new Set(refs)];
    // Names for the refs that no longer apply (a secret deleted since has none).
    const known = new Map((await this.secrets.rows(run.workspaceId, asked.filter((ref) => !allowed.has(ref)))).map((row) => [row.id, row.name]));
    const answer: RunSecretValues = { secrets: [], refused: [] };
    const used: Array<{ row: SecretRow; approvalId: string | null }> = [];
    for (const ref of asked) {
      const row = allowed.get(ref);
      if (!row) {
        answer.refused.push({ name: known.get(ref) ?? '', valueRef: ref, reason: 'not_allowed' });
        continue;
      }
      const refusal = keptOut(row);
      if (refusal) {
        answer.refused.push({ name: row.name, valueRef: ref, reason: 'not_on_servers', message: refusal });
        continue;
      }
      let approvalId: string | null = null;
      if (use === 'chats') {
        approvalId = await this.approvalFor(run.id, row.name);
        if (!approvalId) {
          answer.refused.push({ name: row.name, valueRef: ref, reason: 'not_approved' });
          continue;
        }
      }
      const value = this.secrets.open(row);
      if (value === null) {
        answer.refused.push({ name: row.name, valueRef: ref, reason: 'unreadable' });
        continue;
      }
      answer.secrets.push({ name: row.name, valueRef: ref, value });
      used.push({ row, approvalId });
    }
    if (used.length) await this.record(run, use, used);
    return answer;
  }

  /**
   * The secrets that apply to a run now: its kind of use, then scope and `uses`, the narrowest per
   * name. None for the built-in agent, a remote runner's run, or a chat whose `use_secret` is Off.
   */
  private async resolve(run: Run): Promise<{ use: SecretUse; rows: SecretRow[] }> {
    // A run "Fix the failing check" started counts as fixing a check, as a routine's `check.failed` run does.
    // A helper is its top lead's kind of use (contracts/secrets.md, "Which runs"); a lead that is gone asks, as in chats.
    const top = run.rootRunId && run.rootRunId !== run.id ? await this.runs.findOneBy({ id: run.rootRunId }) : null;
    const lead: RunOrigin | null = run.rootRunId && run.rootRunId !== run.id ? (top ? await this.originOf(top) : { kind: 'chat', routineId: null, firingEvent: null }) : null;
    const use = treeUse(await this.originOf(run), lead);
    // A Mac's run gets none (refsFor and remoteValues keep Macs out before this).
    if (run.agent.harness === BUILT_IN_HARNESS) return { use, rows: [] };
    if (use === 'chats' && ruleForTool(USE_SECRET, await this.runsService.rulesFor(run), false) === 'off') return { use, rows: [] };
    const candidates = (await this.secrets.rows(run.workspaceId)).filter((row) => covers(row, use, run.routineId));
    if (!candidates.length) return { use, rows: [] };
    const places = await this.placesOf(run);
    return { use, rows: narrowest(candidates.filter((row) => applies(row, places))) };
  }

  /** What started a run, for its kind of use. */
  private async originOf(run: Run): Promise<RunOrigin> {
    return { kind: runShape(run.kind), routineId: run.routineId, firingEvent: await this.firingEvent(run.firingId), fixesCheck: !!run.fixesCheck };
  }

  /** Where a run works, for scopes (contracts/secrets.md, "Scope"). */
  private async placesOf(run: Run): Promise<RunPlaces> {
    if (run.kind === 'task' && run.taskId) {
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
      if (!folder) return { folder: null, checkouts: [], reach: new Set() };
      const checkouts = (await readMountEntries(this.db, run.workspaceId))
        .filter((mount) => mount.rootId === folder.rootId && isAtOrInside(mount.path, folder.path))
        .map((mount) => mount.id);
      return { folder: folder.path, checkouts, reach: null };
    }
    // A routine's chat run counts its routine's team folder as its folder.
    if (run.routineId) {
      const rows: Array<{ name: string }> = await this.db.query(
        `SELECT t."name" FROM "routines" r JOIN "teams" t ON t."id" = r."team_id" WHERE r."id" = $1`,
        [run.routineId],
      );
      return rows[0] ? { folder: `/${rows[0].name}`, checkouts: [], reach: null } : { folder: null, checkouts: [], reach: new Set() };
    }
    // A chat run: the folders and repos its person can open.
    const teams: Array<{ id: string }> = await this.db.query(
      `SELECT t."id" FROM "teams" t JOIN "workspace_members" m ON m."workspace_id" = t."workspace_id" AND m."user_id" = $2
       WHERE t."workspace_id" = $1
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [run.workspaceId, run.startedBy],
    );
    return { folder: null, checkouts: [], reach: new Set(teams.map((team) => team.id)) };
  }

  /** The GitHub event of the routine firing that started a run, such as `check.failed`. */
  private async firingEvent(firingId: string | null): Promise<string | null> {
    if (!firingId) return null;
    const rows: Array<{ event: string | null }> = await this.db.query(`SELECT "github"->>'event' AS "event" FROM "routine_firings" WHERE "id" = $1`, [firingId]);
    return rows[0]?.event ?? null;
  }

  /** The allowed `use_secret` card of a chat run for that name, if any. */
  private async approvalFor(runId: string, name: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "approvals" WHERE "run_id" = $1 AND "tool" = $2 AND "status" = 'allowed' AND "input"->>'name' = $3
       ORDER BY "decided_at" DESC NULLS LAST LIMIT 1`,
      [runId, USE_SECRET, name],
    );
    return rows[0]?.id ?? null;
  }

  /** The audit trail, and each secret's `lastUsedAt`. */
  private async record(run: Run, use: SecretUse, used: Array<{ row: SecretRow; approvalId: string | null }>): Promise<void> {
    await this.db.transaction(async (manager) => {
      for (const { row, approvalId } of used) {
        await manager.query(
          `INSERT INTO "secret_uses" ("workspace_id", "secret_id", "name", "run_id", "use", "approval_id") VALUES ($1, $2, $3, $4, $5, $6)`,
          [run.workspaceId, row.id, row.name, run.id, use, approvalId],
        );
      }
      await manager.query(`UPDATE "secrets" SET "last_used_at" = now() WHERE "id" = ANY($1::uuid[])`, [used.map(({ row }) => row.id)]);
    });
    this.logger.log(`Run ${run.id} got ${used.length} secret${used.length === 1 ? '' : 's'}: ${used.map(({ row }) => row.name).join(', ')}`);
  }
}
