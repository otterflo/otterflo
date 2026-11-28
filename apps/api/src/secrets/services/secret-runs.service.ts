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
import { applies, covers, narrowest, type RunPlaces, runUse, type SecretUse } from '../lib/secret-rules.js';
import { type SecretRow, SecretsService } from './secrets.service.js';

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

export type RefusedReason = 'not_allowed' | 'not_approved' | 'unreadable';

/** `POST /internal/runs/:runId/secrets`. Holds values: never log it. */
export interface RunSecretValues {
  secrets: Array<{ name: string; valueRef: string; value: string }>;
  refused: Array<{ name: string; valueRef: string; reason: RefusedReason }>;
}

/**
 * Secrets in runs (contracts/secrets.md, "API to runner"): the context's `secrets`, by reference,
 * through RunContextParts; and the values, which the runner fetches right before the agent starts,
 * checked again and recorded in the audit trail.
 */
@Injectable()
export class SecretRunsService implements OnModuleInit {
  private readonly logger = new Logger(SecretRunsService.name);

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

  /** The context's `secrets`: what the run may get, and whether its person is asked first. */
  async refsFor(run: Run, options: { remote: boolean }): Promise<RunSecretRef[]> {
    if (options.remote) return [];
    const { use, rows } = await this.resolve(run);
    return rows.map((row) => ({ name: row.name, valueRef: row.id, ask: use === 'chats', scope: row.path }));
  }

  /** The values of the refs that still apply to the run, recorded as uses. */
  async values(runId: string, refs: readonly string[]): Promise<RunSecretValues> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    // A remote runner's run never gets secrets: it is unknown here, as for the context.
    if (!run || run.runnerId) throw notFound('Run not found.');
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
    const use = runUse({ kind: run.kind, routineId: run.routineId, firingEvent: await this.firingEvent(run.firingId), fixesCheck: !!run.fixesCheck });
    if (run.agent.harness === BUILT_IN_HARNESS || run.runnerId) return { use, rows: [] };
    if (use === 'chats' && ruleForTool(USE_SECRET, await this.runsService.rulesFor(run), false) === 'off') return { use, rows: [] };
    const candidates = (await this.secrets.rows(run.workspaceId)).filter((row) => covers(row, use, run.routineId));
    if (!candidates.length) return { use, rows: [] };
    const places = await this.placesOf(run);
    return { use, rows: narrowest(candidates.filter((row) => applies(row, places))) };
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
