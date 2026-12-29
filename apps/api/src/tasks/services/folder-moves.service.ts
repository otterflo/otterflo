import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { decodeText, mediaTypeFor } from '../../mcp/lib/paths.js';
import { lockRoutine } from '../../routines/lib/routine-lock.js';
import type { Trigger } from '../../routines/lib/routine-types.js';
import { BY_OTTERFLO, recordVersion, triggerInput } from '../../routines/lib/routine-versions.js';
import { GOING_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { scopeKey } from '../../secrets/lib/secret-rules.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import { movedGlob, movedPath, movedSubpath, pathBelow } from '../lib/folder-move.js';
import { parseTaskFile, updateTaskFile } from '../lib/task-file.js';
import { folderKey, MAX_TASK_FILE_BYTES, segmentsOf, tooLargeMessage } from '../lib/task-paths.js';
import { isTransient } from './task-index.consumer.js';
import { fileRefOf, TaskIndexService } from './task-index.service.js';
import type { TaskStorage } from './task-storage.js';

const MARKDOWN = mediaTypeFor('task.md');
/** Saves retried when someone else saves a task file at the same moment. */
const SAVE_ATTEMPTS = 3;

/** A folder that moved: where it was and where it is, each a workspace path in its share root. */
export interface FolderMove {
  workspaceId: string;
  from: { rootId: string; path: string };
  to: { rootId: string; path: string };
}

/** What followed a move, and what still names the old path, with why. */
export interface FollowedMove {
  secrets: number;
  pluginAccess: number;
  connectFlows: number;
  routines: number;
  taskFiles: number;
  kept: Array<{ what: string; reason: string }>;
}

interface TeamRow {
  id: string;
  root_id: string;
}

/** A routine that listens to changes in its folder: its team folder, or its project's. */
interface ListeningRoutine {
  id: string;
  name: string;
  team_id: string;
  triggers: Trigger[];
  team_name: string;
  project_path: string | null;
}

/** Whether `path` is at or inside one of `folders` (lower-cased), as SQL over a text column. */
const insideAny = (column: string, param: string) =>
  `EXISTS (SELECT 1 FROM unnest(${param}::text[]) f WHERE lower(${column}) = f OR starts_with(lower(${column}), f || '/'))`;

/**
 * "A folder moved: P → Q" (contracts/tasks-api.md, "The projects folder"): everything that names a
 * path at or inside P by its path, rather than by id, is rewritten to name it inside Q. Names
 * compare as storage compares them (any case), at whole names only. Rewritten here:
 *
 * - folder-scoped secrets and workspace plugin accounts' folder entries (and pending connect
 *   flows' entries), which name a path below a team folder;
 * - routines' event-trigger globs that spell out a path into P, relative to the routine's folder;
 * - task files whose `design:` names a design in P: the file is saved with only that line
 *   changed, and the index row with it.
 *
 * Not rewritten, on purpose: ids already follow (projects, tasks, comments, routines' projects,
 * file comments and reviews); the task index and search follow storage's change events; a live
 * agent session's sandbox holds a copy at the old path and ends itself ("folder_changed") at its
 * next run; ended runs' scopes and changed files are history. Storage refuses to move a folder
 * that holds a repo, so repo mounts never need it.
 *
 * Only the one-time projects move calls it today; a person's own move could call it too. The
 * caller chooses who rewrites task files (`taskFiles`).
 */
@Injectable()
export class FolderMovesService {
  private readonly logger = new Logger(FolderMovesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly index: TaskIndexService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  /**
   * The active runs (queued, running or waiting for an approval) that work at or inside one of
   * `folders`: a task run on a task file there, a run whose session holds a copy of a folder
   * there, or a run whose write scope is there. Their ids.
   */
  async activeRunsIn(workspaceId: string, folders: string[]): Promise<string[]> {
    if (!folders.length) return [];
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT r.id FROM runs r LEFT JOIN agent_sessions s ON s.id = r.session_id
       WHERE r.workspace_id = $1 AND r.status = ANY($2::text[])
         AND (EXISTS (SELECT 1 FROM task_index t WHERE t.workspace_id = r.workspace_id AND t.task_id = r.task_id AND ${insideAny('t.path', '$3')})
           OR (s.folder IS NOT NULL AND ${insideAny('s.folder', '$3')})
           OR (r.write_scope IS NOT NULL AND ${insideAny("r.write_scope->>'path'", '$3')}))
       ORDER BY r.created_at, r.id`,
      [workspaceId, [...GOING_RUN_STATUSES], folders.map(folderKey)],
    );
    return rows.map((row) => row.id);
  }

  /**
   * Rewrites what names a path at or inside `move.from` to name it inside `move.to`. The database
   * changes are made together; task files after, each on its own. `taskFiles` gives the access to
   * read and save task files in a team folder. Storage or Postgres being down throws (it is safe
   * to call again: what followed already names nothing in `from`); a reference that can't follow
   * is in `kept`, and logged.
   */
  async followMove(move: FolderMove, taskFiles: (rootId: string) => Promise<TaskStorage>): Promise<FollowedMove> {
    const result: FollowedMove = { secrets: 0, pluginAccess: 0, connectFlows: 0, routines: 0, taskFiles: 0, kept: [] };
    if (move.from.rootId === move.to.rootId && folderKey(move.from.path) === folderKey(move.to.path)) return result;
    const teams: TeamRow[] = await this.dataSource.query(`SELECT id, root_id FROM teams WHERE workspace_id = $1 AND root_id = ANY($2::uuid[])`, [
      move.workspaceId,
      [move.from.rootId, move.to.rootId],
    ]);
    const fromTeam = teams.find((team) => team.root_id === move.from.rootId) ?? null;
    const toTeam = teams.find((team) => team.root_id === move.to.rootId) ?? null;
    // Below the team folder: the path without its first name.
    const fromSub = segmentsOf(move.from.path).slice(1).join('/');
    const toSub = segmentsOf(move.to.path).slice(1).join('/');

    await this.dataSource.transaction(async (tx) => {
      if (fromTeam && fromSub) {
        result.secrets = await this.followSecrets(tx, move, fromTeam, toTeam, fromSub, toSub, result.kept);
        result.pluginAccess = await this.followPluginAccess(tx, move, fromTeam, toTeam, fromSub, toSub, result.kept);
        result.connectFlows = await this.followConnectFlows(tx, move, fromTeam, toTeam, fromSub, toSub);
      }
      result.routines = await this.followRoutines(tx, move, result.kept);
    });
    if (result.secrets) await this.agentFiles.touch(move.workspaceId, 'everyone', 'secret_changed');
    if (result.pluginAccess) await this.agentFiles.touch(move.workspaceId, 'everyone', 'plugin_changed');

    await this.followDesigns(move, taskFiles, result);
    for (const kept of result.kept) {
      this.logger.warn(`Folder move ${move.from.path} → ${move.to.path} in workspace ${move.workspaceId}: ${kept.what} still names the old path: ${kept.reason}`);
    }
    return result;
  }

  /** Folder-scoped secrets: a path below a team folder, and the key that keeps names unique per folder. */
  private async followSecrets(
    tx: EntityManager,
    move: FolderMove,
    fromTeam: TeamRow,
    toTeam: TeamRow | null,
    fromSub: string,
    toSub: string,
    kept: FollowedMove['kept'],
  ): Promise<number> {
    const rows: Array<{ id: string; name: string; subpath: string }> = await tx.query(
      `SELECT id, name, subpath FROM secrets WHERE workspace_id = $1 AND scope_kind = 'folder' AND team_id = $2 AND subpath IS NOT NULL ORDER BY id FOR UPDATE`,
      [move.workspaceId, fromTeam.id],
    );
    let followed = 0;
    for (const row of rows) {
      const subpath = movedSubpath(row.subpath, fromSub, toSub);
      if (subpath === null) continue;
      if (!toTeam) {
        kept.push({ what: `the secret ${row.name}`, reason: `${move.to.path} is in no team folder` });
        continue;
      }
      const key = scopeKey({ kind: 'folder', teamId: toTeam.id, subpath });
      // An UPDATE answers [rows, count].
      const [, count]: [unknown, number] = await tx.query(
        `UPDATE secrets s SET team_id = $2, subpath = $3, scope_key = $4
         WHERE s.id = $1 AND NOT EXISTS (SELECT 1 FROM secrets o WHERE o.workspace_id = s.workspace_id AND o.name = s.name AND o.scope_key = $4 AND o.id <> s.id)`,
        [row.id, toTeam.id, subpath, key],
      );
      if (count) followed++;
      else kept.push({ what: `the secret ${row.name}`, reason: `another secret named ${row.name} is set for /${segmentsOf(move.to.path)[0]}/${subpath}` });
    }
    return followed;
  }

  /** Workspace plugin accounts' folder entries. One that the new folder already has is merged into it. */
  private async followPluginAccess(
    tx: EntityManager,
    move: FolderMove,
    fromTeam: TeamRow,
    toTeam: TeamRow | null,
    fromSub: string,
    toSub: string,
    kept: FollowedMove['kept'],
  ): Promise<number> {
    const rows: Array<{ id: string; account_id: string; subpath: string }> = await tx.query(
      `SELECT x.id, x.account_id, x.subpath FROM plugin_account_access x JOIN plugin_accounts a ON a.id = x.account_id
       WHERE a.workspace_id = $1 AND x.team_id = $2 AND x.subpath IS NOT NULL ORDER BY x.id FOR UPDATE OF x`,
      [move.workspaceId, fromTeam.id],
    );
    let followed = 0;
    for (const row of rows) {
      const subpath = movedSubpath(row.subpath, fromSub, toSub);
      if (subpath === null) continue;
      if (!toTeam) {
        kept.push({ what: `a plugin account's entry for ${move.from.path}`, reason: `${move.to.path} is in no team folder` });
        continue;
      }
      const [, count]: [unknown, number] = await tx.query(
        `UPDATE plugin_account_access x SET team_id = $2, subpath = $3
         WHERE x.id = $1 AND NOT EXISTS (SELECT 1 FROM plugin_account_access o
           WHERE o.account_id = x.account_id AND o.team_id = $2 AND lower(COALESCE(o.subpath, '')) = lower($3) AND o.id <> x.id)`,
        [row.id, toTeam.id, subpath],
      );
      // The account already reaches the new folder: the old entry goes.
      if (!count) await tx.query(`DELETE FROM plugin_account_access WHERE id = $1`, [row.id]);
      followed++;
    }
    return followed;
  }

  /** Connect flows still pending: the entries their account gets when it is connected. */
  private async followConnectFlows(
    tx: EntityManager,
    move: FolderMove,
    fromTeam: TeamRow,
    toTeam: TeamRow | null,
    fromSub: string,
    toSub: string,
  ): Promise<number> {
    if (!toTeam) return 0;
    const rows: Array<{ id: string; used_by: Array<{ teamId: string; subpath: string | null }> }> = await tx.query(
      `SELECT id, used_by FROM plugin_connect_flows WHERE workspace_id = $1 AND status = 'pending' ORDER BY id FOR UPDATE`,
      [move.workspaceId],
    );
    let followed = 0;
    for (const row of rows) {
      let changed = false;
      const entries = new Map<string, { teamId: string; subpath: string | null }>();
      for (const entry of Array.isArray(row.used_by) ? row.used_by : []) {
        const subpath = entry.teamId === fromTeam.id && entry.subpath ? movedSubpath(entry.subpath, fromSub, toSub) : null;
        const next = subpath === null ? entry : { teamId: toTeam.id, subpath };
        changed ||= subpath !== null;
        entries.set(`${next.teamId}:${(next.subpath ?? '').toLowerCase()}`, next);
      }
      if (!changed) continue;
      await tx.query(`UPDATE plugin_connect_flows SET used_by = $2::jsonb WHERE id = $1`, [row.id, JSON.stringify([...entries.values()])]);
      followed++;
    }
    return followed;
  }

  /**
   * Routines' event triggers whose glob spells out a path into the folder, relative to the
   * routine's folder (its team folder, or its project's). A routine whose own folder moved needs
   * nothing: its globs are relative to it.
   */
  private async followRoutines(tx: EntityManager, move: FolderMove, kept: FollowedMove['kept']): Promise<number> {
    const listening = (routineId: string | null): Promise<ListeningRoutine[]> =>
      tx.query(
        `SELECT r.id, r.name, r.team_id, r.triggers, t.name AS team_name, p.path AS project_path
         FROM routines r JOIN teams t ON t.id = r.team_id LEFT JOIN project_index p ON p.id = r.project_id
         WHERE r.workspace_id = $1 AND ($2::uuid IS NULL OR r.id = $2) AND r.triggers @> '[{"kind": "event"}]'::jsonb ORDER BY r.id ${routineId ? 'FOR UPDATE OF r' : ''}`,
        [move.workspaceId, routineId],
      );
    let followed = 0;
    for (const { id } of (await listening(null)).filter((routine) => this.movedTriggers(routine, move).names)) {
      // Its turn, then as it is now: a change of it since is kept.
      await lockRoutine(tx, id);
      const [routine] = await listening(id);
      if (!routine) continue;
      const { triggers, outside } = this.movedTriggers(routine, move);
      kept.push(...outside);
      if (!triggers) continue;
      await tx.query(`UPDATE routines SET triggers = $2::jsonb WHERE id = $1`, [id, JSON.stringify(triggers)]);
      await recordVersion(tx, {
        routine: { id, workspaceId: move.workspaceId, teamId: routine.team_id },
        kind: 'changed',
        by: BY_OTTERFLO,
        change: { fields: ['triggers'], before: { triggers: routine.triggers.map(triggerInput) }, after: { triggers: triggers.map(triggerInput) } },
      });
      followed++;
    }
    return followed;
  }

  /** A routine's triggers after a move: null when none changes, what can't follow, and whether any names the folder at all. */
  private movedTriggers(routine: ListeningRoutine, move: FolderMove): { triggers: Trigger[] | null; outside: FollowedMove['kept']; names: boolean } {
    const folder = routine.project_path ?? `/${routine.team_name}`;
    const fromRel = pathBelow(move.from.path, folder);
    const toRel = pathBelow(move.to.path, folder);
    const outside: FollowedMove['kept'] = [];
    let changed = false;
    let names = false;
    const triggers = routine.triggers.map((trigger) => {
      // Only a glob that spells out a path into the folder names it.
      if (fromRel === null || trigger.kind !== 'event' || !trigger.path || movedGlob(trigger.path, fromRel, fromRel) === null) return trigger;
      names = true;
      if (toRel === null) {
        outside.push({ what: `the routine "${routine.name}"`, reason: `${move.to.path} is outside its folder ${folder}` });
        return trigger;
      }
      const path = movedGlob(trigger.path, fromRel, toRel)!;
      if (path === trigger.path) return trigger;
      changed = true;
      return { ...trigger, path };
    });
    return { triggers: changed ? triggers : null, outside, names };
  }

  /** Task files whose `design:` names a design at or inside the folder, by the index. */
  private async followDesigns(move: FolderMove, taskFiles: (rootId: string) => Promise<TaskStorage>, result: FollowedMove): Promise<void> {
    const rows: Array<{ node_id: string; root_id: string; path: string }> = await this.dataSource.query(
      `SELECT node_id, root_id, path FROM task_index WHERE workspace_id = $1 AND design IS NOT NULL AND ${insideAny('design', '$2')} ORDER BY path`,
      [move.workspaceId, [folderKey(move.from.path)]],
    );
    const access = new Map<string, Promise<TaskStorage>>();
    for (const row of rows) {
      try {
        if (!access.has(row.root_id)) access.set(row.root_id, taskFiles(row.root_id));
        const done = await this.rewriteDesign(await access.get(row.root_id)!, move, row.node_id);
        if (done === true) result.taskFiles++;
        else if (done) result.kept.push({ what: row.path, reason: done });
      } catch (error) {
        if (isTransient(error)) throw error;
        result.kept.push({ what: row.path, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  /**
   * Saves a task file with its `design:` moved, changing that line alone, and stores the index row
   * from what was saved. True when saved; null when the file names no design in the folder (any
   * longer); otherwise why it stays as it is.
   */
  private async rewriteDesign(storage: TaskStorage, move: FolderMove, nodeId: string): Promise<true | string | null> {
    for (let attempt = 1; ; attempt++) {
      const node = await storage.node(nodeId);
      if (!node || node.kind !== 'file') return null;
      if ((node.size ?? 0) > MAX_TASK_FILE_BYTES) return tooLargeMessage('The task file');
      let text: string | null;
      let version: number;
      try {
        const content = await storage.files.readContent(node.id, undefined, { maxBytes: MAX_TASK_FILE_BYTES });
        text = decodeText(content.bytes);
        version = content.version ?? node.version ?? 1;
      } catch (error) {
        if (error instanceof FileTooLargeError) return tooLargeMessage('The task file');
        throw error;
      }
      if (text === null) return null;
      const parsed = parseTaskFile(text, node.name);
      const design = parsed.design ? movedPath(parsed.design, move.from.path, move.to.path) : null;
      if (design === null) return null;
      const next = updateTaskFile(text, { design }, node.name);
      if (next === text) return null;
      // Front matter that reads only with recovery is rewritten whole: that is a person's call.
      if (!onlyOneLineChanged(text, next)) return `its front matter doesn't read cleanly, so Otterflo leaves it as it is: change its design line to ${design}`;
      try {
        const saved = await storage.files.saveContent(node.id, version, Buffer.from(next), MARKDOWN);
        await this.index.writeTask(
          { ...fileRefOf(move.workspaceId, saved.node), version: saved.version.version, updatedBy: saved.version.createdBy },
          parseTaskFile(next, saved.node.name),
        );
        return true;
      } catch (error) {
        // Someone saved it at the same moment: read it again.
        if (error instanceof StorageError && error.status === 409 && attempt < SAVE_ATTEMPTS) continue;
        throw error;
      }
    }
  }
}

/** Whether `next` is `text` with exactly one line changed. */
function onlyOneLineChanged(text: string, next: string): boolean {
  const a = text.split('\n');
  const b = next.split('\n');
  return a.length === b.length && a.filter((line, i) => line !== b[i]).length === 1;
}
