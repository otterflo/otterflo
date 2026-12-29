import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { TaskStorageService } from '../../tasks/services/task-storage.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { FiringDto } from '../dto/routines.dto.js';
import type { FiringChange } from '../lib/routine-types.js';

/** Folders looked up at once, and at most. */
const LOOKUPS_AT_ONCE = 6;
const MAX_LOOKUPS = 200;

/** The file (or task file) a change is of, from its key; empty for one without a key. */
export const nodeOf = (change: FiringChange): string => change.key?.split(':')[1] ?? '';

/** The team folder a path is in, by its name. */
const teamNameIn = (path: string): string => path.split('/')[1] ?? '';

/** The folder a firing's summary names ("3 changes in /Marketing"); empty when it names none. */
const placeIn = (firing: FiringDto): string => (firing.trigger.kind === 'event' ? firing.summary.slice(firing.summary.indexOf('/')) : '');

/**
 * Which files a routine heard of have left since, so their names aren't told on. A folder that goes
 * into someone's Private, or into another team's folder, takes its files along, and storage tells of
 * that folder alone. So once anything has left the team folder it was in, a file that last changed
 * before that is told only while the folder it was in is there for whoever asks. A deleted file
 * stays told: its folder is there.
 */
@Injectable()
export class RoutineChangesService {
  private readonly logger = new Logger(RoutineChangesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly taskStorage: TaskStorageService,
  ) {}

  /** The files among these changes that went where this person can't follow. */
  async goneFor(actor: Actor, routine: { workspaceId: string; teamId: string }, changes: readonly FiringChange[]): Promise<Set<string>> {
    const byRoot = await this.byRoot(routine, changes);
    if (!byRoot.size) return new Set();
    // What search has in the team folder it was in is there: nearly always all of it.
    const rows: Array<{ node_id: string; root_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT "node_id", "root_id" FROM "search_documents" WHERE "workspace_id" = $1 AND "node_id" = ANY($2::uuid[])`,
      [routine.workspaceId, [...byRoot.values()].flatMap((nodeIds) => [...nodeIds])],
    );
    for (const row of rows) byRoot.get(row.root_id)?.delete(row.node_id);
    return this.gone(routine.workspaceId, byRoot, async () => {
      const { token } = await this.storageAccess.issue(actor, routine.workspaceId, undefined, actor.apiKey ? {} : { myFiles: 'read' });
      return this.storage.withToken(token);
    });
  }

  /** The files of these changes by the team folder each was in: the routine's, or the one it worked in before. */
  private async byRoot(routine: { teamId: string }, changes: readonly FiringChange[]): Promise<Map<string, Set<string>>> {
    const byRoot = new Map<string, Set<string>>();
    if (!changes.some((change) => isUuid(nodeOf(change)))) return byRoot;
    const [team]: Array<{ root_id: string }> = await this.dataSource.query(`SELECT "root_id" FROM "teams" WHERE "id" = $1`, [routine.teamId]);
    for (const change of changes) {
      const [nodeId, rootId] = [nodeOf(change), change.rootId ?? team?.root_id];
      if (isUuid(nodeId) && rootId) byRoot.set(rootId, (byRoot.get(rootId) ?? new Set()).add(nodeId));
    }
    return byRoot;
  }

  /**
   * These firings without the places of projects that have left. A firing and its results keep the
   * folder they were for as its path was then. Once anything has left the team folder it was in, a
   * path with no project at it any more is told as the team folder it was in, which is what the
   * routine itself says once its project is gone.
   */
  async withoutPlacesGone(teamId: string, firings: FiringDto[]): Promise<FiringDto[]> {
    const paths = firings.flatMap((firing) => [placeIn(firing), ...(firing.results ?? []).map((result) => result.folder?.path ?? '')]);
    // A team folder's own path has one name in it, a project's more.
    const projects = [...new Set(paths)].filter((path) => path.split('/').length > 2);
    if (!projects.length) return firings;
    const rows: Array<{ path: string }> = await this.dataSource.query(
      `SELECT n."path" FROM "teams" t CROSS JOIN unnest($2::text[]) AS n("path")
       WHERE t."id" = $1 AND NOT EXISTS (SELECT 1 FROM "project_index" p WHERE p."workspace_id" = t."workspace_id" AND p."path" = n."path")`,
      [teamId, projects],
    );
    if (!rows.length) return firings;
    // The routine's team folder, and those the paths name: it may have worked in another one then.
    const left: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT t."id", lower(t."name") AS "name" FROM "teams" own JOIN "teams" t ON t."workspace_id" = own."workspace_id"
       WHERE own."id" = $1 AND (t."id" = own."id" OR lower(t."name") = ANY($2::text[]))
         AND EXISTS (SELECT 1 FROM "activity" a WHERE a."workspace_id" = t."workspace_id" AND a."event"->>'fromRootId' = t."root_id"::text)`,
      [teamId, [...new Set(rows.map((row) => teamNameIn(row.path).toLowerCase()))]],
    );
    const ofItsOwn = left.some((team) => team.id === teamId);
    const gone = new Set(rows.flatMap(({ path }) => (ofItsOwn || left.some((team) => team.name === teamNameIn(path).toLowerCase()) ? [path] : [])));
    if (!gone.size) return firings;
    const teamFolder = (path: string) => `/${teamNameIn(path)}`;
    return firings.map((firing) => ({
      ...firing,
      summary: gone.has(placeIn(firing)) ? firing.summary.replace(placeIn(firing), teamFolder) : firing.summary,
      results:
        firing.results?.map((result) =>
          result.folder && gone.has(result.folder.path)
            ? { ...result, folder: { teamId: result.folder.teamId, name: teamNameIn(result.folder.path), path: teamFolder(result.folder.path) } }
            : result,
        ) ?? null,
    }));
  }

  /** The files among these changes that aren't in the team folder they were in any more. */
  async goneFrom(routine: { workspaceId: string; teamId: string }, changes: readonly FiringChange[]): Promise<Set<string>> {
    return this.gone(routine.workspaceId, await this.byRoot(routine, changes), async (rootId) => (await this.taskStorage.forIndex(routine.workspaceId, rootId)).files);
  }

  private async gone(workspaceId: string, byRoot: ReadonlyMap<string, ReadonlySet<string>>, open: (rootId: string) => Promise<StorageSession>): Promise<Set<string>> {
    const gone = new Set<string>();
    for (const [rootId, nodeIds] of byRoot) {
      if (nodeIds.size) for (const nodeId of await this.goneOf(workspaceId, rootId, [...nodeIds], () => open(rootId))) gone.add(nodeId);
    }
    return gone;
  }

  /** The same for the files that were in one team folder. */
  private async goneOf(workspaceId: string, rootId: string, nodeIds: string[], open: () => Promise<StorageSession>): Promise<string[]> {
    const [{ left_at: leftAt }]: [{ left_at: string | null }] = await this.dataSource.query(
      `SELECT max("seq") AS "left_at" FROM "activity" WHERE "workspace_id" = $1 AND "event"->>'fromRootId' = $2`,
      [workspaceId, rootId],
    );
    if (!leftAt) return [];
    // What sits right in the team folder has no folder to go with: only a move of its own takes it away.
    const inDoubt: Array<{ node_id: string; folder_id: string }> = await this.dataSource.query(
      `SELECT "node_id", "folder_id" FROM (
         SELECT DISTINCT ON ("event"->>'nodeId') "event"->>'nodeId' AS "node_id", "event"->>'parentId' AS "folder_id", "seq"
         FROM "activity" WHERE "workspace_id" = $1 AND "event"->>'nodeId' = ANY($2::text[])
         ORDER BY "event"->>'nodeId', "seq" DESC) newest
       WHERE "seq" <= $3 AND "folder_id" <> $4`,
      [workspaceId, nodeIds, leftAt, rootId],
    );
    const there = await this.there([...new Set(inDoubt.map((row) => row.folder_id))].slice(0, MAX_LOOKUPS), open);
    return inDoubt.flatMap((row) => (there.has(row.folder_id) ? [] : [row.node_id]));
  }

  /** Which of these folders are there for whoever asks. Without storage's answer, none: what may have gone isn't told. */
  private async there(folderIds: string[], open: () => Promise<StorageSession>): Promise<Set<string>> {
    const found = new Set<string>();
    if (!folderIds.length) return found;
    try {
      const session = await open();
      for (let i = 0; i < folderIds.length; i += LOOKUPS_AT_ONCE) {
        await Promise.all(folderIds.slice(i, i + LOOKUPS_AT_ONCE).map(async (id) => ((await session.node(id)) ? found.add(id) : null)));
      }
    } catch (error) {
      this.logger.warn(`Routines: what may have left isn't told, the storage service didn't answer (${error instanceof Error ? error.message : String(error)})`);
    }
    return found;
  }
}
