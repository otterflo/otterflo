import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { SystemStorageService } from '../../tokens/services/system-storage.service.js';
import { type CaseRename, caseRenames } from '../lib/folder-case.js';
import { PROJECT_FILE_NAME } from '../lib/project-file.js';
import { FolderMovesService } from './folder-moves.service.js';
import { isTransient } from './task-index.consumer.js';
import { TaskIndexService } from './task-index.service.js';

/** A rename holds its workspace this long. */
const LEASE = "interval '10 minutes'";
/** The first pass waits this long, after the projects' move has had its own start. */
const START_DELAY_MS = 15_000;
/** A pass that left a workspace waiting (for runs, or for its projects' move) is followed by another this much later. */
const RETRY_MS = 60_000;
/** Passes one API process makes at most after failures; the next start tries again. */
const MAX_FAILED_PASSES = 10;
/** Postgres: relation does not exist (the migration hasn't run). */
const UNDEFINED_TABLE = '42P01';

/** What one pass over a workspace did. */
export interface WorkspaceCaseRename {
  /** The workspace's rename ran to the end: it won't run again. */
  done: boolean;
  renamed: Array<{ from: string; to: string }>;
  kept: Array<{ path: string; reason: string }>;
  /** Team folders left for the next pass, and the active runs working in them. */
  waiting: Array<{ path: string; runs: string[] }>;
}

const codeOf = (error: unknown) => (error as { driverError?: { code?: string } } | null)?.driverError?.code;

/** `/Marketing/tasks` named `Tasks`: `/Marketing/Tasks`. */
const renamedPath = (rename: CaseRename) => `${rename.path.slice(0, rename.path.lastIndexOf('/'))}/${rename.name}`;

/**
 * The one-time rename of `tasks` and `projects` folders to `Tasks` and `Projects`
 * (contracts/tasks-api.md, "The projects folder", 2026-12-08): in each team folder, its own
 * `tasks` and `projects` and each project's `tasks`. It runs when the API starts, for each
 * workspace that waits for it in `folder_case_renames` (every workspace from before the release),
 * once, and only after that workspace's projects have moved into their folder
 * (ProjectsFolderMoveService). A workspace's row takes a lease while it renames.
 *
 * Only the letter case changes, and every path in Otterflo compares without case (the index, path
 * references, the storage service's names), so nothing that names a path needs to follow; the
 * index takes the new spelling from the rename's change event, and from here at once. The sync
 * engine's folder and the drive apply a rename that only changes case in two steps on a disk that
 * ignores case (crates/otterflo-sync). A team folder with an active run working in it waits for a
 * later pass, since a run's view compares names exactly. Renames are made as Otterflo, with a token
 * for one team folder that can list and write there and nothing else; private roots are never
 * touched (a person's own files have no team tasks folder).
 */
@Injectable()
export class FolderCaseRenameService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(FolderCaseRenameService.name);
  private running = true;
  private failedPasses = 0;
  private pass: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly system: SystemStorageService,
    private readonly folderMoves: FolderMovesService,
    private readonly index: TaskIndexService,
  ) {}

  onApplicationBootstrap(): void {
    // Tests rename a workspace when they choose (renameWorkspace).
    if (process.env.NODE_ENV === 'test') return;
    this.passLater(START_DELAY_MS);
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    await this.pass;
  }

  private passLater(delayMs: number): void {
    this.timer = setTimeout(() => {
      this.pass = this.renamePending().then(
        ({ failed, waiting }) => {
          if (failed) this.failedPasses++;
          if (waiting > failed || (failed && this.failedPasses < MAX_FAILED_PASSES)) this.again();
        },
        (error: unknown) => {
          this.logger.warn(`Folder case rename: ${error instanceof Error ? error.message : String(error)}`);
          if (++this.failedPasses < MAX_FAILED_PASSES) this.again();
        },
      );
    }, delayMs);
  }

  private again(): void {
    if (this.running) this.passLater(RETRY_MS);
  }

  /** Renames every workspace that waits and is ready, one at a time. */
  async renamePending(): Promise<{ done: number; waiting: number; failed: number }> {
    let done = 0;
    let waiting = 0;
    let failed = 0;
    const tried = new Set<string>();
    while (this.running) {
      let workspaceId: string | null;
      try {
        workspaceId = await this.claim(null, tried);
      } catch (error) {
        if (codeOf(error) !== UNDEFINED_TABLE) throw error;
        this.logger.warn('Folder case rename: waiting for its table (run the migrations).');
        return { done, waiting: waiting + 1, failed: failed + 1 };
      }
      if (!workspaceId) break;
      tried.add(workspaceId);
      try {
        if ((await this.run(workspaceId)).done) done++;
        else waiting++;
      } catch (error) {
        waiting++;
        failed++;
        this.logger.warn(`Folder case rename of workspace ${workspaceId} waits for another try: ${error instanceof Error ? error.message : String(error)}`);
        await this.release(workspaceId);
      }
    }
    // Workspaces whose projects haven't moved yet wait for a later pass.
    const [{ count }]: Array<{ count: number }> = await this.dataSource
      .query(`SELECT count(*)::int AS count FROM folder_case_renames WHERE done_at IS NULL`)
      .catch(() => [{ count: 0 }]);
    return { done, waiting: Math.max(waiting, count), failed };
  }

  /** Renames one workspace now and waits for it (tests and tools). Null when it doesn't wait for the rename, isn't ready, or another instance holds it. */
  async renameWorkspace(workspaceId: string): Promise<WorkspaceCaseRename | null> {
    if (!(await this.claim(workspaceId))) return null;
    try {
      return await this.run(workspaceId);
    } catch (error) {
      await this.release(workspaceId);
      throw error;
    }
  }

  /**
   * Takes the lease of `workspaceId`, or of the oldest workspace that waits (not in `skip`), once
   * its projects' move is done. SKIP LOCKED and the second check make it safe with several
   * instances claiming at once.
   */
  private async claim(workspaceId: string | null, skip: ReadonlySet<string> = new Set()): Promise<string | null> {
    const [rows]: [Array<{ workspace_id: string }>, number] = await this.dataSource.query(
      `UPDATE folder_case_renames m SET lease_until = now() + ${LEASE}, updated_at = now()
       WHERE m.workspace_id = (
           SELECT w.workspace_id FROM folder_case_renames w
           WHERE w.done_at IS NULL AND (w.lease_until IS NULL OR w.lease_until < now())
             AND NOT EXISTS (SELECT 1 FROM project_folder_moves p WHERE p.workspace_id = w.workspace_id AND p.done_at IS NULL)
             AND ($1::uuid IS NULL OR w.workspace_id = $1::uuid) AND NOT (w.workspace_id = ANY($2::uuid[]))
           ORDER BY w.created_at, w.workspace_id LIMIT 1 FOR UPDATE SKIP LOCKED)
         AND m.done_at IS NULL AND (m.lease_until IS NULL OR m.lease_until < now())
       RETURNING m.workspace_id`,
      [workspaceId, [...skip]],
    );
    return rows[0]?.workspace_id ?? null;
  }

  private async release(workspaceId: string): Promise<void> {
    await this.dataSource
      .query(`UPDATE folder_case_renames SET lease_until = NULL, updated_at = now() WHERE workspace_id = $1 AND done_at IS NULL`, [workspaceId])
      .catch(() => undefined);
  }

  private async run(workspaceId: string): Promise<WorkspaceCaseRename> {
    const result: WorkspaceCaseRename = { done: false, renamed: [], kept: [], waiting: [] };
    const teams: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT root_id FROM teams WHERE workspace_id = $1 ORDER BY is_general DESC, lower(name), id`,
      [workspaceId],
    );
    for (const team of teams) {
      if (!this.running) throw new Error('The API stopped before the rename finished.');
      await this.renameTeam(workspaceId, team.root_id, result);
    }
    result.done = !result.waiting.length;
    await this.dataSource.query(
      `UPDATE folder_case_renames SET done_at = CASE WHEN $4 THEN now() END, lease_until = NULL, renamed = renamed + $2, kept = $3, updated_at = now()
       WHERE workspace_id = $1`,
      [workspaceId, result.renamed.length, result.kept.length, result.done],
    );
    if (result.renamed.length || result.kept.length || result.waiting.length) {
      this.logger.log(
        `Folder case rename of workspace ${workspaceId}: ${result.renamed.length} renamed, ${result.kept.length} kept their names` +
          (result.waiting.length ? `; ${result.waiting.length} team folders wait for runs` : ''),
      );
    }
    return result;
  }

  private async renameTeam(workspaceId: string, rootId: string, result: WorkspaceCaseRename): Promise<void> {
    const mover = await this.system.forTeamFolder(workspaceId, rootId, ['list', 'write']);
    if (!mover) return;
    const root = await mover.node(rootId);
    if (!root) return;
    const [projects, tasks] = await Promise.all([
      mover.list({ under: rootId, match: PROJECT_FILE_NAME }),
      mover.list({ under: rootId, match: 'tasks' }),
    ]);
    const top = await mover.list({ under: rootId, depth: 1, match: 'projects' });
    const nodes = new Map<string, StorageNode>();
    for (const node of [...projects.nodes, ...tasks.nodes, ...top.nodes]) nodes.set(node.id, node);
    const found = caseRenames(rootId, [...nodes.values()]);
    if (!found.length) return;

    // A run's view compares names exactly: a team folder with work in one of these folders waits.
    const runs = await this.folderMoves.activeRunsIn(
      workspaceId,
      found.map((rename) => rename.path),
    );
    if (runs.length) {
      this.logger.log(`Folder case rename of workspace ${workspaceId}: ${root.path} waits for ${runs.length} active runs`);
      result.waiting.push({ path: root.path, runs });
      return;
    }

    for (const rename of found) {
      try {
        const renamed = await mover.rename(rename.nodeId, rename.name);
        result.renamed.push({ from: rename.path, to: renamed.path });
      } catch (error) {
        if (isTransient(error) || !(error instanceof StorageError)) throw error;
        const reason = error.message;
        this.logger.warn(`Folder case rename of workspace ${workspaceId}: ${rename.path} keeps its name: ${reason}`);
        result.kept.push({ path: rename.path, reason });
        continue;
      }
      // The index takes the new spelling now, as from the rename's change event.
      await this.index.reconcile(workspaceId, rootId, rename.nodeId).catch((error: unknown) => {
        this.logger.warn(
          `Folder case rename of workspace ${workspaceId}: the index follows ${renamedPath(rename)} from its change event instead (${error instanceof Error ? error.message : String(error)})`,
        );
      });
    }
  }
}
