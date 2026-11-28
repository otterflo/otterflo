import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { CachedMap, MapDatabase, MapFolderView, MapTeam } from '../lib/map-types.js';
import { chatMapScope, MAP_ROOTS_REF, MAP_ROOTS_SEQ } from '../lib/chat-scope.js';
import { renderMap } from '../lib/render.js';
import { MapView, type RootAccess, TOP } from '../lib/view.js';
import { RepoFoldersService } from './repo-folders.service.js';
import { WorkspaceMapCache } from './workspace-map-cache.service.js';

/** REST answers hold at most this many folders; deeper ones get `children: null` and `truncated`. */
export const MAX_ANSWER_FOLDERS = 2_000;
export const DEFAULT_JSON_DEPTH = 3;
export const MAX_DEPTH = 10;

export interface MapAnswer {
  path: string;
  depth: number;
  builtAt: string;
  cursor: string;
  truncated: boolean;
  folder: MapFolderView;
}

/** What a run's map covers: a task run's team folder, or for a chat run the folders every member can open. */
export interface RunMapInput {
  runId: string;
  workspaceId: string;
  workspaceName: string;
  userId: string;
  personName: string;
  kind: 'chat' | 'task';
  /** A chat run's chat: who reads it now decides what its map shows. */
  chatId: string | null;
  /** A task run's folder (its project or team folder), as the task is now. */
  folder: { path: string; rootId: string } | null;
  /** A coding agent's run: its folder is the sandbox's working folder. */
  coding: boolean;
}

/** "2026-11-27 10:04 UTC" */
export const stamp = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const TAIL = 'Paths are workspace paths. Top levels come first; deeper folders are summarized. Use workspace_map with a path, or describe_folder, for more.';

/** Why a path isn't shown: the same words for nothing there, a file, and a folder the reader can't open. */
export const nothingAt = (path: string, who = 'you') => `Nothing at ${path} that ${who} can open.`;

/**
 * The workspace map for people and runs (contracts/workspace-map.md): the cached map
 * (WorkspaceMapCache), filtered for one reader with teams, access, data sources and repositories
 * read now.
 */
@Injectable()
export class WorkspaceMapService {
  private readonly logger = new Logger(WorkspaceMapService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cache: WorkspaceMapCache,
    private readonly shareRoots: ShareRootsService,
    private readonly access: WorkspaceAccessService,
    private readonly repos: RepoFoldersService,
  ) {}

  /** The workspace's teams, with which one is General. */
  async teams(workspaceId: string): Promise<MapTeam[]> {
    const rows: Array<{ id: string; name: string; key: string; root_id: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT "id", "name", "key", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 ORDER BY lower("name"), "id"`,
      [workspaceId],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id, isGeneral: row.is_general }));
  }

  /** The data sources mounted in the workspace's team folders (contracts/data-sources.md, "Placement"). */
  async databases(workspaceId: string): Promise<MapDatabase[]> {
    const rows: Array<{ id: string; name: string; kind: string; status: string; team_id: string; tables: number | string | null }> = await this.dataSource.query(
      `SELECT "id", "name", "kind", "status", "team_id", COALESCE(jsonb_array_length("catalog"->'tables'), 0) AS "tables"
         FROM "sources" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, status: row.status, teamId: row.team_id, tables: Number(row.tables ?? 0) }));
  }

  async workspaceName(workspaceId: string): Promise<string> {
    const rows: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.name ?? 'The workspace';
  }

  /** The cached map; storage being down is a 503. */
  async mapOf(workspaceId: string): Promise<CachedMap> {
    try {
      return await this.cache.get(workspaceId);
    } catch (error) {
      if (error instanceof StorageError && (error.unavailable || error.status >= 500)) throw storageUnavailable();
      throw error;
    }
  }

  /** One reader's view: the folders they can open, narrowed by `only` (a run's reach). `knownTeams`: the teams, when the caller read them already. */
  async viewFor(workspaceId: string, userId: string, only?: ReadonlySet<string> | null, knownTeams?: MapTeam[]): Promise<MapView> {
    const [map, teams, access, databases, repos] = await Promise.all([
      this.mapOf(workspaceId),
      knownTeams ?? this.teams(workspaceId),
      this.shareRoots.accessOf(workspaceId, userId),
      this.databases(workspaceId),
      this.repos.forWorkspace(workspaceId),
    ]);
    return new MapView({ map, teams, access, only, databases, repos });
  }

  /** `GET /v1/workspaces/:id/map` as JSON. */
  async answer(actor: Actor, workspaceId: string, query: { path?: string; depth?: number }): Promise<MapAnswer> {
    await this.access.membership(actor, workspaceId);
    const path = cleanPath(query.path);
    const view = await this.viewFor(workspaceId, actor.userId);
    const folder = view.resolve(path);
    if (!folder) throw notFound(nothingAt(path));
    const depth = query.depth ?? DEFAULT_JSON_DEPTH;
    const budget = { folders: MAX_ANSWER_FOLDERS, truncated: false };
    const shown = view.toView(folder, depth, budget);
    return { path: view.path(folder), depth, builtAt: view.map.builtAt, cursor: view.map.cursor, truncated: budget.truncated, folder: shown };
  }

  /** `GET /v1/workspaces/:id/map?format=markdown`: the inline map under `path`. */
  async markdown(actor: Actor, workspaceId: string, query: { path?: string; depth?: number }): Promise<string> {
    await this.access.membership(actor, workspaceId);
    const path = cleanPath(query.path);
    const [view, workspaceName] = await Promise.all([this.viewFor(workspaceId, actor.userId), this.workspaceName(workspaceId)]);
    const folder = view.resolve(path);
    if (!folder) throw notFound(nothingAt(path));
    return renderMap(view, folder, { intro: [personIntro(workspaceName, displayName(actor), view.map.builtAt)], depth: query.depth });
  }

  /**
   * The inline map a run's context carries (contracts/workspace-map.md, "The run context"), or
   * null when there is none: a task run without a folder, a folder its person can't open, or a
   * map that can't be built. A chat run's map shows what its person can open, narrowed to what
   * every reader of an already shared chat can open, and the folders it shows count as used at
   * the run's start (`recordShown`), so a reader added later who can't open them gets the run's
   * answers hidden. It never fails the run: without the record, there is no map.
   */
  async forRun(input: RunMapInput): Promise<string | null> {
    try {
      const teams = await this.teams(input.workspaceId);
      if (input.kind === 'task') {
        if (!input.folder) return null;
        const view = await this.viewFor(input.workspaceId, input.userId, new Set([input.folder.rootId]), teams);
        const root = view.roots()[0];
        if (!root) return null;
        const intro = [`${input.workspaceName}: the ${root.name} folder, where this task's run works, as ${input.personName} can open it, at ${stamp(view.map.builtAt)}.`];
        if (input.coding) intro.push(`You work in ${input.folder.path}: it is the current folder in your sandbox.`);
        intro.push(TAIL);
        return renderMap(view, TOP, { intro });
      }
      const scope = chatMapScope(input.userId, input.chatId ? await this.chatReaders(input.workspaceId, input.chatId) : []);
      const view = await this.viewFor(input.workspaceId, input.userId, scope.only, teams);
      await this.recordShown(input.runId, view.roots().map((root) => root.rootId));
      const intro = scope.shared
        ? [
            `${input.workspaceName}: the folders everyone who reads this chat can open, at ${stamp(view.map.builtAt)}.`,
            `Other folders ${input.personName} can open aren't listed here: workspace_map lists them.`,
            TAIL,
          ]
        : [personIntro(input.workspaceName, input.personName, view.map.builtAt)];
      return renderMap(view, TOP, { intro });
    } catch (error) {
      this.logger.warn(`Workspace map for run ${input.runId}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** A chat's readers now: its creator and its members, each still in the workspace, with what each can open. */
  private async chatReaders(workspaceId: string, chatId: string): Promise<Array<{ userId: string; access: RootAccess }>> {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT x."user_id" FROM (
         SELECT "created_by" AS "user_id" FROM "chats" WHERE "id" = $1
         UNION SELECT "user_id" FROM "chat_members" WHERE "chat_id" = $1
       ) x
       WHERE EXISTS (SELECT 1 FROM "workspace_members" wm WHERE wm."workspace_id" = $2 AND wm."user_id" = x."user_id")`,
      [chatId, workspaceId],
    );
    return Promise.all(rows.map(async (row) => ({ userId: row.user_id, access: await this.shareRoots.accessOf(workspaceId, row.user_id) })));
  }

  /**
   * Records the folders a chat run's map shows as used at the run's start, the way a step that
   * touched them is recorded (contracts/chat-sharing.md, "The workspace map"): a `run_roots` row
   * at seq 0. Reading the context again adds to it, never takes away.
   */
  private async recordShown(runId: string, roots: string[]): Promise<void> {
    if (!roots.length) return;
    await this.dataSource.query(
      `INSERT INTO "run_roots" ("run_id", "seq", "kind", "ref", "roots") VALUES ($1, ${MAP_ROOTS_SEQ}, 'step', '${MAP_ROOTS_REF}', $2::uuid[])
       ON CONFLICT ("run_id", "seq") DO UPDATE
         SET "roots" = ARRAY(SELECT DISTINCT u FROM unnest("run_roots"."roots" || EXCLUDED."roots") AS u)`,
      [runId, roots],
    );
  }
}

/** The intro of a map for a person, or the run's person. */
export function personIntro(workspaceName: string, personName: string, builtAt: string): string {
  return `${workspaceName}, as ${personName} can open it, at ${stamp(builtAt)}. ${TAIL}`;
}

/** A path as REST takes it: "/" by default; "." and ".." are refused. */
export function cleanPath(input: string | undefined): string {
  const raw = (input ?? '/').trim();
  if (raw.includes('\0')) throw invalid('Paths cannot contain NUL characters.');
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '.' || segment === '..')) throw invalid('Paths cannot contain "." or "..".');
  return `/${segments.join('/')}`;
}

