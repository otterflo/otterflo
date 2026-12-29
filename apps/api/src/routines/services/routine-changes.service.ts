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

const nodesOf = (changes: readonly FiringChange[]) => [...new Set(changes.map(nodeOf))].filter(isUuid);

/** The folder a firing's summary names ("3 changes in /Marketing"); empty when it names none. */
const placeIn = (firing: FiringDto): string => (firing.trigger.kind === 'event' ? firing.summary.slice(firing.summary.indexOf('/')) : '');

/**
 * Which files a routine heard of have left since, so their names aren't told on. A folder that goes
 * into someone's Private, or into another team's folder, takes its files along, and storage tells of
 * that folder alone. So once anything has left the routine's team folder, a file that last changed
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
    const nodeIds = nodesOf(changes);
    if (!nodeIds.length) return new Set();
    // What search has in the team folder is there: nearly always all of it.
    const rows: Array<{ node_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT s."node_id" FROM "search_documents" s JOIN "teams" t ON t."root_id" = s."root_id" WHERE t."id" = $1 AND s."node_id" = ANY($2::uuid[])`,
      [routine.teamId, nodeIds],
    );
    const here = new Set(rows.map((row) => row.node_id));
    return this.gone(routine, nodeIds.filter((nodeId) => !here.has(nodeId)), async () => {
      const { token } = await this.storageAccess.issue(actor, routine.workspaceId, undefined, actor.apiKey ? {} : { myFiles: 'read' });
      return this.storage.withToken(token);
    });
  }

  /**
   * These firings without the places of projects that have left. A firing and its results keep the
   * folder they were for as its path was then. Once anything has left the routine's team folder, a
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
       WHERE t."id" = $1 AND NOT EXISTS (SELECT 1 FROM "project_index" p WHERE p."workspace_id" = t."workspace_id" AND p."path" = n."path")
         AND EXISTS (SELECT 1 FROM "activity" a WHERE a."workspace_id" = t."workspace_id" AND a."event"->>'fromRootId' = t."root_id"::text)`,
      [teamId, projects],
    );
    if (!rows.length) return firings;
    const gone = new Set(rows.map((row) => row.path));
    const teamFolder = (path: string) => `/${path.split('/')[1]}`;
    return firings.map((firing) => ({
      ...firing,
      summary: gone.has(placeIn(firing)) ? firing.summary.replace(placeIn(firing), teamFolder) : firing.summary,
      results:
        firing.results?.map((result) =>
          result.folder && gone.has(result.folder.path)
            ? { ...result, folder: { teamId: result.folder.teamId, name: teamFolder(result.folder.path).slice(1), path: teamFolder(result.folder.path) } }
            : result,
        ) ?? null,
    }));
  }

  /** The files among these changes that aren't in the routine's team folder any more. */
  async goneFrom(routine: { workspaceId: string; teamId: string }, changes: readonly FiringChange[]): Promise<Set<string>> {
    return this.gone(routine, nodesOf(changes), async (rootId) => (await this.taskStorage.forIndex(routine.workspaceId, rootId)).files);
  }

  private async gone(
    routine: { workspaceId: string; teamId: string },
    nodeIds: string[],
    open: (rootId: string) => Promise<StorageSession>,
  ): Promise<Set<string>> {
    if (!nodeIds.length) return new Set();
    const [team]: Array<{ root_id: string; left_at: string | null }> = await this.dataSource.query(
      `SELECT t."root_id", (SELECT max(a."seq") FROM "activity" a WHERE a."workspace_id" = t."workspace_id" AND a."event"->>'fromRootId' = t."root_id"::text) AS "left_at"
       FROM "teams" t WHERE t."id" = $1`,
      [routine.teamId],
    );
    if (!team?.left_at) return new Set();
    // What sits right in the team folder has no folder to go with: only a move of its own takes it away.
    const inDoubt: Array<{ node_id: string; folder_id: string }> = await this.dataSource.query(
      `SELECT "node_id", "folder_id" FROM (
         SELECT DISTINCT ON ("event"->>'nodeId') "event"->>'nodeId' AS "node_id", "event"->>'parentId' AS "folder_id", "seq"
         FROM "activity" WHERE "workspace_id" = $1 AND "event"->>'nodeId' = ANY($2::text[])
         ORDER BY "event"->>'nodeId', "seq" DESC) newest
       WHERE "seq" <= $3 AND "folder_id" <> $4`,
      [routine.workspaceId, nodeIds, team.left_at, team.root_id],
    );
    const there = await this.there([...new Set(inDoubt.map((row) => row.folder_id))].slice(0, MAX_LOOKUPS), () => open(team.root_id));
    return new Set(inDoubt.flatMap((row) => (there.has(row.folder_id) ? [] : [row.node_id])));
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
