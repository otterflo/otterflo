import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { DESIGN_SUFFIX, designDisplayName } from '@otterflo/design';
import { AppError } from '../../common/lib/errors.js';
import { DesignError, DesignFiles, insideDesign } from '../../design/lib/design-files.js';
import { legacyDesignFolders, refreshDesign, systemKitReader } from '../../design/lib/design-index.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { SystemStorageService } from '../../tokens/services/system-storage.service.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { PendingFollow } from '../entities/project-folder-move.entity.js';
import { PROJECT_FILE_NAME } from '../lib/project-file.js';
import { folderKey, joinPath, PROJECTS_FOLDER, projectsFolderIsFileMessage, type TopLevelProject, topLevelProjects } from '../lib/task-paths.js';
import { type FollowedMove, FolderMovesService } from './folder-moves.service.js';
import { isTransient } from './task-index.consumer.js';
import { TaskIndexService } from './task-index.service.js';
import { TaskStorageService } from './task-storage.js';

/** A move holds its workspace this long, and renews the lease while it works. */
const LEASE = "interval '10 minutes'";
const RENEW_EVERY_MS = 60_000;
/** The first pass waits this long, so the API is up before it changes anything. */
const START_DELAY_MS = 5_000;
/** A pass that left a workspace waiting is followed by another this much later. */
const RETRY_MS = 60_000;
/** Passes one API process makes at most after failures (storage or Postgres down); the next start tries again. Waiting for runs has no limit. */
const MAX_FAILED_PASSES = 10;
/** Postgres: relation does not exist (the migration hasn't run). */
const UNDEFINED_TABLE = '42P01';

/** A project folder that stayed where it was, and why. */
export interface KeptProject {
  path: string;
  reason: string;
}

/** What one pass over a workspace did. */
export interface WorkspaceMove {
  /** The workspace's move ran to the end: it won't run again. False while a team folder waits for runs. */
  done: boolean;
  moved: Array<{ from: string; to: string; followed: FollowedMove }>;
  kept: KeptProject[];
  /** Legacy designs renamed out of their `.design` names, and those that kept them (contracts/design.md, "The one-time rename"). */
  designs: { renamed: Array<{ from: string; to: string; followed: FollowedMove }>; kept: KeptProject[] };
  /** Team folders left for the next pass, and the active runs working in their projects or designs. */
  waiting: Array<{ path: string; runs: string[] }>;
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
 * storage or Postgres being down leaves the workspace waiting for a later pass instead. A team
 * folder with an active run working in one of the projects to move waits for a later pass whole,
 * while the workspace's other team folders move.
 *
 * The move is made as PROJECTS_MOVER ("Otterflo"), with a token for one team folder at a time that
 * can list and write there and nothing else (TaskStorageService.forProjectsMove). A move only gives
 * the folder another parent in the same team folder (never another team folder: that would need a
 * move ticket, which the mover never gets): the folder keeps its id and name, and so does
 * everything in it. The index follows each move at once (the same reconcile as a folder's change
 * event), so project ids, task IDs and links stay as they were; then what names a path in the
 * folder by its path follows it too (FolderMovesService.followMove). Each move is recorded in the
 * row's `following` before it is made and cleared once that is done, so a pass cut short still
 * finishes it.
 *
 * Then, in the same pass, designs made before 2026-12-03 lose their ending (contracts/design.md,
 * "The one-time rename"): each `<name>.design` folder in a team folder, not inside another, gets a
 * design.json when it has none (so it stays a design at every step), is renamed `<name>` (a name
 * taken stays as it is, logged), what names it by its path follows, and then its legacy
 * `<id>.html` artboard files are renamed after their artboards, design.json records them in
 * `files`, and index.html is written. Renames are made with a token that lists and writes; reading
 * the artboards and writing design.json and index.html with a separate one that also reads, for
 * that team folder only; the brand kit is read only in that team folder or General. A team folder
 * with an active run working in one of its designs waits, as for projects.
 */
@Injectable()
export class ProjectsFolderMoveService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ProjectsFolderMoveService.name);
  private running = true;
  private failedPasses = 0;
  private pass: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly files: TaskStorageService,
    private readonly index: TaskIndexService,
    private readonly folderMoves: FolderMovesService,
    private readonly system: SystemStorageService,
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
        ({ failed, waiting }) => {
          if (failed) this.failedPasses++;
          if (waiting > failed || (failed && this.failedPasses < MAX_FAILED_PASSES)) this.again();
        },
        (error: unknown) => {
          this.logger.warn(`Projects folder move: ${error instanceof Error ? error.message : String(error)}`);
          if (++this.failedPasses < MAX_FAILED_PASSES) this.again();
        },
      );
    }, delayMs);
  }

  private again(): void {
    if (this.running) this.passLater(RETRY_MS);
  }

  /**
   * Moves every workspace that waits, one at a time. `waiting`: the ones left for a later pass,
   * `failed` of them because something failed (the others wait for runs).
   */
  async movePending(): Promise<{ done: number; waiting: number; failed: number }> {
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
        this.logger.warn('Projects folder move: waiting for its table (run the migrations).');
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
        this.logger.warn(`Projects folder move of workspace ${workspaceId} waits for another try: ${error instanceof Error ? error.message : String(error)}`);
        await this.release(workspaceId);
      }
    }
    return { done, waiting, failed };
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

  /** Lets go of a workspace whose move failed or waits: the next pass, or the next start, goes on with it. */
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
      const result: WorkspaceMove = { done: false, moved: [], kept: [], designs: { renamed: [], kept: [] }, waiting: [] };
      // Moves a pass before made but didn't see through.
      await this.finishFollowing(workspaceId, result);
      const teams: Array<{ root_id: string }> = await this.dataSource.query(
        `SELECT root_id FROM teams WHERE workspace_id = $1 ORDER BY is_general DESC, lower(name), id`,
        [workspaceId],
      );
      for (const team of teams) {
        // Stopped part way (the API is shutting down): the workspace isn't done, and goes on later.
        if (!this.running) throw new Error('The API stopped before the move finished.');
        await this.moveTeam(workspaceId, team.root_id, result);
      }
      // Then designs, where projects are now; a team folder that waits for runs waits whole.
      const waits = new Set(result.waiting.map((wait) => wait.path.toLowerCase()));
      for (const team of teams) {
        if (!this.running) throw new Error('The API stopped before the move finished.');
        await this.renameDesigns(workspaceId, team.root_id, waits, result);
      }
      result.done = !result.waiting.length;
      // Moves are counted as they are made; what stayed is what the last pass found.
      await this.dataSource.query(
        `UPDATE project_folder_moves SET done_at = CASE WHEN $3 THEN now() END, lease_until = NULL, kept = $2, updated_at = now() WHERE workspace_id = $1`,
        [workspaceId, result.kept.length, result.done],
      );
      if (result.moved.length || result.kept.length || result.waiting.length || result.designs.renamed.length || result.designs.kept.length) {
        this.logger.log(
          `Projects folder move of workspace ${workspaceId}: ${result.moved.length} moved into their team's ${PROJECTS_FOLDER} folder, ` +
            `${result.kept.length} stayed where they were; designs: ${result.designs.renamed.length} renamed without .design, ` +
            `${result.designs.kept.length} kept their names${result.waiting.length ? `; ${result.waiting.length} team folders wait for runs` : ''}`,
        );
      }
      return result;
    } finally {
      clearInterval(renew);
    }
  }

  /** Moves one team folder's top-level projects into its projects folder, unless a run works in one of them. */
  private async moveTeam(workspaceId: string, rootId: string, result: WorkspaceMove): Promise<void> {
    const storage = await this.files.forProjectsMove(workspaceId, rootId);
    const root = await storage.node(rootId);
    // Archived since the teams were read: nothing of it to move.
    if (!root) return;
    const { nodes } = await storage.files.list({ under: rootId, depth: 2, match: PROJECT_FILE_NAME });
    const found = topLevelProjects(root.path, nodes);
    if (!found.length) return;

    // A run working in a project folder would lose its place: the team folder waits for the next pass.
    const runs = await this.folderMoves.activeRunsIn(workspaceId, found.map((project) => project.path));
    if (runs.length) {
      this.logger.log(`Projects folder move of workspace ${workspaceId}: ${root.path} waits for ${runs.length} active runs in its projects`);
      result.waiting.push({ path: root.path, runs });
      return;
    }

    let projects: StorageNode;
    try {
      projects = await storage.folderIn(root, PROJECTS_FOLDER, projectsFolderIsFileMessage);
    } catch (error) {
      if (!isRefusal(error)) throw error;
      for (const project of found) result.kept.push(this.keep(workspaceId, project, (error as Error).message));
      return;
    }

    for (const project of found) {
      // A project named "projects" from before: it is the team's projects folder.
      if (project.folderId === projects.id) {
        result.kept.push(this.keep(workspaceId, project, `it is the team's ${PROJECTS_FOLDER} folder itself`));
        continue;
      }
      const pending: PendingFollow = { nodeId: project.folderId, rootId, from: project.path, to: joinPath(projects.path, project.name) };
      await this.following(workspaceId, pending);
      let moved: StorageNode;
      try {
        moved = await storage.move(project.folderId, projects.id);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        await this.followed(workspaceId, project.folderId);
        const taken = error instanceof StorageError && error.status === 409 && error.code === 'name_taken';
        result.kept.push(this.keep(workspaceId, project, taken ? `${joinPath(projects.path, project.name)} is taken` : (error as Error).message));
        continue;
      }
      await this.dataSource.query(`UPDATE project_folder_moves SET moved = moved + 1, updated_at = now() WHERE workspace_id = $1`, [workspaceId]);
      result.moved.push({ from: project.path, to: moved.path, followed: await this.follow(workspaceId, { ...pending, to: moved.path }) });
    }
  }

  /**
   * Renames one team folder's legacy designs (contracts/design.md, "The one-time rename"), unless a
   * run works in one of them; a team folder already waiting for runs waits whole.
   */
  private async renameDesigns(workspaceId: string, rootId: string, waits: ReadonlySet<string>, result: WorkspaceMove): Promise<void> {
    const mover = await this.system.forTeamFolder(workspaceId, rootId, ['list', 'write']);
    if (!mover) return;
    const root = await mover.node(rootId);
    // Archived since the teams were read, or waiting for runs in its projects.
    if (!root || waits.has(root.path.toLowerCase())) return;
    const found = legacyDesignFolders((await mover.list({ under: rootId, match: DESIGN_SUFFIX })).nodes);
    if (!found.length) return;

    const runs = await this.folderMoves.activeRunsIn(workspaceId, found.map((design) => design.path));
    if (runs.length) {
      this.logger.log(`Projects folder move of workspace ${workspaceId}: ${root.path} waits for ${runs.length} active runs in its designs`);
      result.waiting.push({ path: root.path, runs });
      return;
    }

    const keep = (path: string, reason: string) => {
      this.logger.warn(`Projects folder move of workspace ${workspaceId}: the design ${path} keeps its name: ${reason}`);
      result.designs.kept.push({ path, reason });
    };
    for (const design of found) {
      const name = designDisplayName(design.name);
      const to = joinPath(design.path.slice(0, design.path.lastIndexOf('/')) || '/', name);
      // Part of a design marked by design.json (in its assets, say): not a design of its own.
      if (await insideDesign(mover, design.path.slice(0, design.path.lastIndexOf('/')))) {
        keep(design.path, 'it is inside another design');
        continue;
      }
      const taken = await mover.resolve(to);
      if (taken && taken.id !== design.id) {
        keep(design.path, `${to} is taken`);
        continue;
      }
      // design.json first: a legacy design may have none, and it must stay a design at every step.
      try {
        await new DesignFiles(mover).ensureManifest({ node: design, path: design.path, name: design.name });
      } catch (error) {
        if (!(error instanceof DesignError) || error.status === 503) throw error;
        keep(design.path, error.message);
        continue;
      }
      const pending: PendingFollow = { kind: 'design', nodeId: design.id, rootId, from: design.path, to };
      await this.following(workspaceId, pending);
      let renamed: StorageNode;
      try {
        renamed = await mover.rename(design.id, name);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        await this.followed(workspaceId, design.id);
        keep(design.path, error instanceof StorageError && error.status === 409 ? `${to} is taken` : (error as Error).message);
        continue;
      }
      result.designs.renamed.push({ from: design.path, to: renamed.path, followed: await this.follow(workspaceId, { ...pending, to: renamed.path }) });
    }
  }

  /**
   * A renamed design's own files (contracts/design.md, "The one-time rename"): its legacy
   * `<id>.html` artboard files renamed after their artboards (as Otterflo, listing and writing),
   * design.json's `files`, and index.html (as Otterflo, reading and writing that team folder only).
   */
  private async tidyDesign(workspaceId: string, rootId: string, nodeId: string): Promise<void> {
    const [files, mover] = await Promise.all([
      this.system.forTeamFolder(workspaceId, rootId, ['list', 'read', 'write']),
      this.system.forTeamFolder(workspaceId, rootId, ['list', 'write']),
    ]);
    if (!files || !mover) return;
    try {
      await refreshDesign(new DesignFiles(files), nodeId, {
        renamer: async () => mover,
        renameLegacy: true,
        kitReader: systemKitReader(this.system, workspaceId, rootId),
      });
    } catch (error) {
      // Gone, or no longer a design: nothing of it to see to. Storage down: the pass waits.
      if (!(error instanceof DesignError) || error.status === 503) throw error;
      this.logger.warn(`Projects folder move of workspace ${workspaceId}: the design ${nodeId}'s files stay as they are: ${error.message}`);
    }
  }

  /**
   * After a folder moved: the index follows (the same reconcile as the folder's change event, which
   * does it again), then what names a path in it by its path, and a design's own files; then the
   * move is no longer pending.
   */
  private async follow(workspaceId: string, move: PendingFollow): Promise<FollowedMove> {
    const node = { id: move.nodeId, path: move.to };
    // A design holds no tasks or projects: the index has nothing to follow.
    if (move.kind !== 'design') {
      await this.index.reconcile(workspaceId, move.rootId, node.id).catch((error: unknown) => {
        this.logger.warn(
          `Projects folder move of workspace ${workspaceId}: the index follows ${node.path} from its change event instead (${error instanceof Error ? error.message : String(error)})`,
        );
      });
    }
    const followed = await this.folderMoves.followMove(
      { workspaceId, from: { rootId: move.rootId, path: move.from }, to: { rootId: move.rootId, path: move.to } },
      // Reading a task file, to change its design line, is the one time the mover reads.
      (taskRoot) => this.files.forProjectsMove(workspaceId, taskRoot, { readTaskFiles: true }),
    );
    if (move.kind === 'design') await this.tidyDesign(workspaceId, move.rootId, move.nodeId);
    await this.followed(workspaceId, move.nodeId);
    return followed;
  }

  /**
   * Moves recorded by a pass that stopped part way: one that was made follows now; one that never
   * was (the folder is still where it was) is forgotten, and the scan moves it again.
   */
  private async finishFollowing(workspaceId: string, result: WorkspaceMove): Promise<void> {
    const rows: Array<{ following: PendingFollow[] }> = await this.dataSource.query(`SELECT following FROM project_folder_moves WHERE workspace_id = $1`, [
      workspaceId,
    ]);
    for (const pending of rows[0]?.following ?? []) {
      let node: StorageNode | null;
      try {
        node = await (await this.files.forProjectsMove(workspaceId, pending.rootId)).node(pending.nodeId);
      } catch (error) {
        if (isTransient(error)) throw error;
        // Its team folder is gone: nothing to follow.
        node = null;
      }
      if (!node || node.rootId !== pending.rootId || folderKey(node.path) === folderKey(pending.from)) {
        await this.followed(workspaceId, pending.nodeId);
        continue;
      }
      const done = { from: pending.from, to: node.path, followed: await this.follow(workspaceId, { ...pending, to: node.path }) };
      if (pending.kind === 'design') result.designs.renamed.push(done);
      else result.moved.push(done);
    }
  }

  /** Records a move about to be made, before it is. */
  private async following(workspaceId: string, pending: PendingFollow): Promise<void> {
    await this.dataSource.query(`UPDATE project_folder_moves SET following = following || $2::jsonb, updated_at = now() WHERE workspace_id = $1`, [
      workspaceId,
      JSON.stringify([pending]),
    ]);
  }

  /** A move whose references followed (or that never happened): no longer pending. */
  private async followed(workspaceId: string, nodeId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE project_folder_moves SET following = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(following) e WHERE e->>'nodeId' <> $2), '[]'::jsonb),
         updated_at = now() WHERE workspace_id = $1`,
      [workspaceId, nodeId],
    );
  }

  /** A project folder that stays where it is, logged with its workspace and path. */
  private keep(workspaceId: string, project: TopLevelProject, reason: string): KeptProject {
    this.logger.warn(`Projects folder move of workspace ${workspaceId}: ${project.path} stays where it is: ${reason}`);
    return { path: project.path, reason };
  }
}
