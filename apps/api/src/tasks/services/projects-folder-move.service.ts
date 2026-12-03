import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError } from '../../common/lib/errors.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { PROJECT_FILE_NAME } from '../lib/project-file.js';
import { joinPath, PROJECTS_FOLDER, projectsFolderIsFileMessage, type TopLevelProject, topLevelProjects } from '../lib/task-paths.js';
import { isTransient } from './task-index.consumer.js';
import { TaskIndexService } from './task-index.service.js';
import { TaskStorageService } from './task-storage.js';

/** A move holds its workspace this long, and renews the lease while it works. */
const LEASE = "interval '10 minutes'";
const RENEW_EVERY_MS = 60_000;
/** The first pass waits this long, so the API is up before it changes anything. */
const START_DELAY_MS = 5_000;
/** A pass that left a workspace waiting (storage or Postgres down) is followed by another this much later. */
const RETRY_MS = 60_000;
/** Passes one API process makes at most; the next start tries again. */
const MAX_PASSES = 10;
/** Postgres: relation does not exist (the migration hasn't run). */
const UNDEFINED_TABLE = '42P01';

/** A project folder that stayed where it was, and why. */
export interface KeptProject {
  path: string;
  reason: string;
}

/** What one workspace's move did. */
export interface WorkspaceMove {
  moved: Array<{ from: string; to: string }>;
  kept: KeptProject[];
}

const codeOf = (error: unknown) => (error as { driverError?: { code?: string } } | null)?.driverError?.code;

/** The storage service, or the API, said no to this one folder: it stays, and the others go on. */
const isRefusal = (error: unknown) => (error instanceof StorageError || error instanceof AppError) && !isTransient(error);

/**
 * The one-time move of projects made before the projects folder (contracts/tasks-api.md, "The
 * projects folder"): in each team folder, every folder right in it that holds a project.md moves
 * whole into the team's `projects/` folder, made when it's missing. It runs when the API starts,
 * for each workspace that waits for it in `project_folder_moves` (every workspace from before the
 * release), once: a workspace's row takes a lease while it moves, so API instances never move one
 * workspace at once, and is marked done after. A folder whose name is taken in `projects/`, or that
 * the storage service won't move (a repo folder, say), stays where it is, and the log says which;
 * storage or Postgres being down leaves the workspace waiting for a later pass instead.
 *
 * The move is made as PROJECTS_MOVER ("Otterflo"), with a token for one team folder at a time that
 * can list and write there and nothing else (TaskStorageService.forProjectsMove). A move only gives
 * the folder another parent in the same team folder (never another team folder: that would need a
 * move ticket, which the mover never gets): the folder keeps its id and name, and so does
 * everything in it. The index follows each move at once (the same reconcile as a folder's change
 * event), so project ids, task IDs and links stay as they were.
 */
@Injectable()
export class ProjectsFolderMoveService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ProjectsFolderMoveService.name);
  private running = true;
  private passes = 0;
  private pass: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly files: TaskStorageService,
    private readonly index: TaskIndexService,
  ) {}

  onApplicationBootstrap(): void {
    // Tests move a workspace when they choose (moveWorkspace).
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
      this.pass = this.movePending().then(
        ({ waiting }) => {
          if (waiting) this.again();
        },
        (error: unknown) => {
          this.logger.warn(`Projects folder move: ${error instanceof Error ? error.message : String(error)}`);
          this.again();
        },
      );
    }, delayMs);
  }

  private again(): void {
    if (this.running && ++this.passes < MAX_PASSES) this.passLater(RETRY_MS);
  }

  /** Moves every workspace that waits, one at a time. `waiting`: the ones left for a later pass. */
  async movePending(): Promise<{ done: number; waiting: number }> {
    let done = 0;
    let waiting = 0;
    const tried = new Set<string>();
    while (this.running) {
      let workspaceId: string | null;
      try {
        workspaceId = await this.claim(null, tried);
      } catch (error) {
        if (codeOf(error) !== UNDEFINED_TABLE) throw error;
        this.logger.warn('Projects folder move: waiting for its table (run the migrations).');
        return { done, waiting: waiting + 1 };
      }
      if (!workspaceId) break;
      tried.add(workspaceId);
      try {
        await this.run(workspaceId);
        done++;
      } catch (error) {
        waiting++;
        this.logger.warn(`Projects folder move of workspace ${workspaceId} waits for another try: ${error instanceof Error ? error.message : String(error)}`);
        await this.release(workspaceId);
      }
    }
    return { done, waiting };
  }

  /**
   * Moves one workspace now and waits for it (tests and tools). Null when it doesn't wait for the
   * move (done already, or made after the release) or another instance holds it.
   */
  async moveWorkspace(workspaceId: string): Promise<WorkspaceMove | null> {
    if (!(await this.claim(workspaceId))) return null;
    try {
      return await this.run(workspaceId);
    } catch (error) {
      await this.release(workspaceId);
      throw error;
    }
  }

  /**
   * Takes the lease of `workspaceId`, or of the oldest workspace that waits (not in `skip`). Null
   * when none waits, or another instance holds it. SKIP LOCKED and the second check make it safe
   * with several instances claiming at once.
   */
  private async claim(workspaceId: string | null, skip: ReadonlySet<string> = new Set()): Promise<string | null> {
    // An UPDATE answers [rows, count].
    const [rows]: [Array<{ workspace_id: string }>, number] = await this.dataSource.query(
      `UPDATE project_folder_moves m SET lease_until = now() + ${LEASE}, updated_at = now()
       WHERE m.workspace_id = (
           SELECT w.workspace_id FROM project_folder_moves w
           WHERE w.done_at IS NULL AND (w.lease_until IS NULL OR w.lease_until < now())
             AND ($1::uuid IS NULL OR w.workspace_id = $1::uuid) AND NOT (w.workspace_id = ANY($2::uuid[]))
           ORDER BY w.created_at, w.workspace_id LIMIT 1 FOR UPDATE SKIP LOCKED)
         AND m.done_at IS NULL AND (m.lease_until IS NULL OR m.lease_until < now())
       RETURNING m.workspace_id`,
      [workspaceId, [...skip]],
    );
    return rows[0]?.workspace_id ?? null;
  }

  /** Lets go of a workspace whose move failed part way: the next pass, or the next start, goes on with it. */
  private async release(workspaceId: string): Promise<void> {
    await this.dataSource
      .query(`UPDATE project_folder_moves SET lease_until = NULL, updated_at = now() WHERE workspace_id = $1 AND done_at IS NULL`, [workspaceId])
      .catch(() => undefined);
  }

  /** The move itself, holding the lease. */
  private async run(workspaceId: string): Promise<WorkspaceMove> {
    const renew = setInterval(() => {
      void this.dataSource
        .query(`UPDATE project_folder_moves SET lease_until = now() + ${LEASE}, updated_at = now() WHERE workspace_id = $1 AND done_at IS NULL`, [workspaceId])
        .catch(() => undefined);
    }, RENEW_EVERY_MS);
    try {
      const teams: Array<{ root_id: string }> = await this.dataSource.query(
        `SELECT root_id FROM teams WHERE workspace_id = $1 ORDER BY is_general DESC, lower(name), id`,
        [workspaceId],
      );
      const result: WorkspaceMove = { moved: [], kept: [] };
      for (const team of teams) {
        // Stopped part way (the API is shutting down): the workspace isn't done, and goes on later.
        if (!this.running) throw new Error('The API stopped before the move finished.');
        const done = await this.moveTeam(workspaceId, team.root_id);
        result.moved.push(...done.moved);
        result.kept.push(...done.kept);
      }
      await this.dataSource.query(
        `UPDATE project_folder_moves SET done_at = now(), lease_until = NULL, moved = $2, kept = $3, updated_at = now() WHERE workspace_id = $1`,
        [workspaceId, result.moved.length, result.kept.length],
      );
      if (result.moved.length || result.kept.length) {
        this.logger.log(
          `Projects folder move of workspace ${workspaceId}: ${result.moved.length} moved into their team's ${PROJECTS_FOLDER} folder, ${result.kept.length} stayed where they were`,
        );
      }
      return result;
    } finally {
      clearInterval(renew);
    }
  }

  /** Moves one team folder's top-level projects into its projects folder. */
  private async moveTeam(workspaceId: string, rootId: string): Promise<WorkspaceMove> {
    const result: WorkspaceMove = { moved: [], kept: [] };
    const storage = await this.files.forProjectsMove(workspaceId, rootId);
    const root = await storage.node(rootId);
    // Archived since the teams were read: nothing of it to move.
    if (!root) return result;
    const { nodes } = await storage.files.list({ under: rootId, depth: 2, match: PROJECT_FILE_NAME });
    const found = topLevelProjects(root.path, nodes);
    if (!found.length) return result;

    let projects: StorageNode;
    try {
      projects = await storage.folderIn(root, PROJECTS_FOLDER, projectsFolderIsFileMessage);
    } catch (error) {
      if (!isRefusal(error)) throw error;
      for (const project of found) result.kept.push(this.keep(workspaceId, project, (error as Error).message));
      return result;
    }

    for (const project of found) {
      // A project named "projects" from before: it is the team's projects folder.
      if (project.folderId === projects.id) {
        result.kept.push(this.keep(workspaceId, project, `it is the team's ${PROJECTS_FOLDER} folder itself`));
        continue;
      }
      let moved: StorageNode;
      try {
        moved = await storage.move(project.folderId, projects.id);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        const taken = error instanceof StorageError && error.status === 409 && error.code === 'name_taken';
        result.kept.push(this.keep(workspaceId, project, taken ? `${joinPath(projects.path, project.name)} is taken` : (error as Error).message));
        continue;
      }
      result.moved.push({ from: project.path, to: moved.path });
      // The index follows now, as it does a folder's change event; that event does the same again.
      await this.index.reconcile(workspaceId, rootId, moved.id).catch((error: unknown) => {
        this.logger.warn(
          `Projects folder move of workspace ${workspaceId}: the index follows ${moved.path} from its change event instead (${error instanceof Error ? error.message : String(error)})`,
        );
      });
    }
    return result;
  }

  /** A project folder that stays where it is, logged with its workspace and path. */
  private keep(workspaceId: string, project: TopLevelProject, reason: string): KeptProject {
    this.logger.warn(`Projects folder move of workspace ${workspaceId}: ${project.path} stays where it is: ${reason}`);
    return { path: project.path, reason };
  }
}
