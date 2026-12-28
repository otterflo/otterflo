// Where a plugin's action happened (contracts/plugins.md, "Actions" and "Activity"): the chat, the
// task or the routine of the run that made it. The action shows to everyone who sees the plugin; its
// place only to who can open it: the chats a person reads, and the tasks and routines in the team
// folders they can read. Framework-free: it takes the query function.
import { readableChats } from '../../chats/lib/readable-chats.js';
import type { LatelyWhere } from './lately.js';

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/** Who reads the actions: their role, and their teams (General included). */
export interface PlaceReader {
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  teamIds: ReadonlySet<string>;
}

/** Where a row's run worked, as an account's recent actions say it: from its `routine_id` and `routine_name`, `task_id` and `chat_id`. */
export function whereOf(row: Record<string, unknown>): LatelyWhere | null {
  if (row.routine_id) return { kind: 'routine', routineId: String(row.routine_id), name: typeof row.routine_name === 'string' ? row.routine_name : '' };
  if (row.task_id) return { kind: 'task', taskId: String(row.task_id), title: null };
  if (row.chat_id) return { kind: 'chat', chatId: String(row.chat_id) };
  return null;
}

/**
 * What the reader is told of each of these places now: the place, or null when they can't open it.
 * One lookup per kind, however many places there are.
 */
export async function openPlaces(query: Query, reader: PlaceReader, places: ReadonlyArray<LatelyWhere | null>): Promise<(place: LatelyWhere | null) => LatelyWhere | null> {
  const { workspaceId, userId } = reader;
  // Owners and admins open every team folder, so every task and routine; a chat is its readers' alone.
  const everyFolder = reader.role !== 'member';
  const teamIds = [...reader.teamIds];
  const inFolders = async (sql: string, ids: string[]): Promise<Set<string>> => {
    if (everyFolder || !ids.length) return new Set();
    const rows = (await query(sql, [workspaceId, [...new Set(ids)], teamIds])) as Array<{ id: string }>;
    return new Set(rows.map((row) => row.id));
  };
  const [chats, tasks, routines] = await Promise.all([
    readableChats(query, workspaceId, userId, places.flatMap((place) => (place?.kind === 'chat' ? [place.chatId] : []))),
    // A task's team folder is the one its ID is bound to, as for who sees its runs.
    inFolders(
      `SELECT ti."task_id" AS "id" FROM "task_ids" ti JOIN "teams" t ON t."workspace_id" = ti."workspace_id" AND t."root_id" = ti."root_id"
        WHERE ti."workspace_id" = $1 AND ti."task_id" = ANY($2::text[]) AND t."id" = ANY($3::uuid[])`,
      places.flatMap((place) => (place?.kind === 'task' ? [place.taskId.toUpperCase()] : [])),
    ),
    inFolders(
      `SELECT ro."id" FROM "routines" ro WHERE ro."workspace_id" = $1 AND ro."id" = ANY($2::uuid[]) AND ro."team_id" = ANY($3::uuid[])`,
      places.flatMap((place) => (place?.kind === 'routine' ? [place.routineId] : [])),
    ),
  ]);
  const opens = (place: LatelyWhere): boolean => {
    if (place.kind === 'chat') return chats.has(place.chatId);
    return everyFolder || (place.kind === 'task' ? tasks.has(place.taskId.toUpperCase()) : routines.has(place.routineId));
  };
  return (place) => (place && opens(place) ? place : null);
}
