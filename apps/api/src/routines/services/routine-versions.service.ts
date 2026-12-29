import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { User } from '../../users/entities/user.entity.js';
import type { ListRoutineVersionsQueryDto, RoutineVersionDto, RoutineVersionsDto } from '../dto/routine-versions.dto.js';
import type { Routine } from '../entities/routine.entity.js';
import type { PausedReason } from '../lib/routine-types.js';
import type { ChangedBy, RoutineFields, VersionField, VersionKind } from '../lib/routine-versions.js';
import { RoutineFoldersService, type Reach } from './routine-folders.service.js';
import { RoutinesService } from './routines.service.js';

interface VersionRow {
  id: string;
  routine_id: string;
  team_id: string;
  /** As its reader counts them (`numbered`). */
  number: number;
  kind: VersionKind;
  reason: PausedReason | null;
  changed_by: string | null;
  agent: ChangedBy['agent'];
  run_id: string | null;
  chat_id: string | null;
  fields: VersionField[];
  before: Partial<RoutineFields> | null;
  after: Partial<RoutineFields> | null;
  created_at: Date;
}

const VERSION_COLUMNS = `v."id", v."routine_id", v."team_id", v."kind", v."reason", v."changed_by", v."agent", v."run_id", v."chat_id", v."fields", v."before", v."after", v."created_at"`;

/**
 * In SQL, the changes of these routines that a reader may read, each with its `number` as they count
 * them: from the oldest that is kept, with no gap where one was made in a folder they can't open.
 */
const numbered = (ofRoutines: string, readable: string) =>
  `SELECT "id", ("oldest" + row_number() OVER (PARTITION BY "routine_id" ORDER BY "version") - 1)::int AS "number"
   FROM (SELECT "id", "routine_id", "team_id", "version", min("version") OVER (PARTITION BY "routine_id") AS "oldest" FROM "routine_versions" WHERE "routine_id" ${ofRoutines}) kept
   WHERE ${readable}::uuid[] IS NULL OR "team_id" = ANY(${readable})`;

/** Whose eyes a version is for. */
interface VersionReader {
  workspaceId: string;
  userId: string;
  reach: Reach;
}

/** What a version is shown against: the routine as it is now. */
type RoutineNow = Pick<Routine, 'ownerId' | 'lanes'>;

/** One change among a workspace's (RoutineVersionsService.inWorkspace), with the routine by its name now. */
export interface WorkspaceRoutineChange extends RoutineVersionDto {
  id: string;
  routine: { id: string; name: string };
  /** The team folder it was in then. */
  teamId: string;
}

export interface WorkspaceChangesQuery {
  /** Only those made before this moment, and only those made at or after `since`. */
  before?: Date;
  since?: Date;
  /** Only those made while the routine was in this team folder. */
  teamId?: string;
  /** What people did themselves, or everything else: what an agent did for someone, what came with a key and what Otterflo did by itself. */
  who?: 'people' | 'agents';
  limit: number;
}

/**
 * Reading the record of a routine's changes (contracts/routines.md, "Changes"); lib/routine-versions.ts
 * writes it. A person who sees the routine reads the changes made while it was in a folder they can
 * open: one made elsewhere is as if it weren't there.
 */
@Injectable()
export class RoutineVersionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly routines: RoutinesService,
    private readonly folders: RoutineFoldersService,
  ) {}

  /** A routine's changes, newest first: 404 for whoever doesn't see the routine. */
  async of(actor: Actor, routineId: string, query: ListRoutineVersionsQueryDto = {}): Promise<RoutineVersionsDto> {
    const { routine, reach } = await this.routines.view(actor, routineId);
    const limit = query.limit ?? 50;
    const rows: VersionRow[] = await this.dataSource.query(
      `SELECT ${VERSION_COLUMNS}, n."number" FROM (${numbered('= $1', '$3')}) n JOIN "routine_versions" v ON v."id" = n."id"
       WHERE $2::int IS NULL OR n."number" < $2 ORDER BY n."number" DESC LIMIT $4`,
      [routine.id, query.before ?? null, this.folders.readable(reach), limit + 1],
    );
    const items = await this.shown(rows.slice(0, limit), new Map([[routine.id, routine]]), { workspaceId: routine.workspaceId, userId: actor.userId, reach });
    return { items: items.map(({ row: _row, ...item }) => item), hasMore: rows.length > limit };
  }

  /**
   * A workspace's changes, newest first, as one person may see them: of the routines they see now,
   * those made while each was in a folder they can open. Whether they are a member is the caller's
   * to check; for someone who isn't, there are none.
   */
  async inWorkspace(workspaceId: string, userId: string, query: WorkspaceChangesQuery): Promise<WorkspaceRoutineChange[]> {
    const reach = await this.folders.reach(workspaceId, userId);
    const byPeople = `(v."agent" IS NULL AND v."changed_by" IS NOT NULL)`;
    const who = query.who ? `AND ${query.who === 'people' ? '' : 'NOT '}${byPeople}` : '';
    const rows: Array<VersionRow & { name: string; owner_id: string; lanes: Routine['lanes'] }> = await this.dataSource.query(
      `WITH page AS (
         SELECT ${VERSION_COLUMNS}, r."name", r."owner_id", r."lanes" FROM "routine_versions" v JOIN "routines" r ON r."id" = v."routine_id"
         WHERE v."workspace_id" = $1 AND ($2::uuid[] IS NULL OR (v."team_id" = ANY($2) AND r."team_id" = ANY($2)))
           AND ($3::timestamptz IS NULL OR v."created_at" < $3) AND ($4::timestamptz IS NULL OR v."created_at" >= $4)
           AND ($5::uuid IS NULL OR v."team_id" = $5) ${who}
         ORDER BY v."created_at" DESC, v."id" DESC LIMIT $6)
       SELECT page.*, n."number" FROM page JOIN (${numbered('IN (SELECT "routine_id" FROM page)', '$2')}) n ON n."id" = page."id"
       ORDER BY page."created_at" DESC, page."id" DESC`,
      [workspaceId, this.folders.readable(reach), query.before ?? null, query.since ?? null, query.teamId ?? null, query.limit],
    );
    const routines = new Map(rows.map((row) => [row.routine_id, { ownerId: row.owner_id, lanes: row.lanes }]));
    const names = new Map(rows.map((row) => [row.routine_id, row.name]));
    const items = await this.shown(rows, routines, { workspaceId, userId, reach });
    return items.map(({ row, ...item }) => ({ id: row.id, routine: { id: row.routine_id, name: names.get(row.routine_id)! }, teamId: row.team_id, ...item }));
  }

  /** The rows as one reader sees them: names, the chats they can open, and nothing of a folder they can't. */
  private async shown(rows: VersionRow[], routines: ReadonlyMap<string, RoutineNow>, reader: VersionReader): Promise<Array<RoutineVersionDto & { row: VersionRow }>> {
    const userIds = [...new Set(rows.flatMap((row) => (row.changed_by ? [row.changed_by] : [])))];
    const [users, chats] = await Promise.all([
      userIds.length ? this.users.findBy({ id: In(userIds) }) : Promise.resolve([]),
      readableChats(
        (sql, params) => this.dataSource.query(sql, params),
        reader.workspaceId,
        reader.userId,
        rows.flatMap((row) => (row.chat_id ? [row.chat_id] : [])),
      ),
    ]);
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    return rows.map((row) => {
      const routine = routines.get(row.routine_id)!;
      // An agent's run outside a chat (a task's) is its person's own to open.
      const opens = row.chat_id ? chats.has(row.chat_id) : row.changed_by === reader.userId;
      return {
        row,
        version: row.number,
        kind: row.kind,
        reason: row.reason,
        at: row.created_at,
        by: row.changed_by ? { userId: row.changed_by, name: names.get(row.changed_by) ?? 'Former member' } : null,
        agent: row.agent ? { id: row.agent.id, name: row.agent.name } : null,
        fields: row.fields,
        before: this.fieldsFor(row.before, routine, reader),
        after: this.fieldsFor(row.after, routine, reader),
        chatId: opens ? row.chat_id : null,
        runId: opens ? row.run_id : null,
      };
    });
  }

  /** One side of a change, as its reader may see it, and as PATCH takes it now. */
  private fieldsFor(fields: Partial<RoutineFields> | null, routine: RoutineNow, reader: VersionReader): Record<string, unknown> | null {
    // What it said while it was in a folder they can't open is that folder's, all of it.
    if (!fields || (fields.folder && !this.folders.canRead(reader.reach, fields.folder.teamId))) return null;
    if (!fields.lanes) return fields;
    const now = new Set(routine.lanes.map((lane) => lane.id));
    const lanes = fields.lanes
      // Its owner undoes a change, so they get every lane; everyone else those in folders they can open.
      .filter((lane) => routine.ownerId === reader.userId || this.folders.canRead(reader.reach, lane.folder.teamId))
      // PATCH takes the id of a lane the routine has: one that was removed comes back as a new lane.
      .map(({ id, ...lane }) => (id && now.has(id) ? { id, ...lane } : lane));
    return { ...fields, lanes };
  }
}
