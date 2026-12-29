import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { type FileRun, shownFiles, type WorkReader } from '../../chats/lib/chat-work.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { opensRun } from '../../runs/lib/active-runs.js';
import type { RunFileChange, RunKind, RunStatus } from '../../runs/lib/run-types.js';
import { filesNow } from '../../search/lib/files-now.js';
import { type Reader, type TeamRoot, withChatFiles } from '../../sharing/lib/hidden-parts.js';
import { type RunQuery, taskRunsHiddenFrom } from '../../sharing/lib/plugin-uses.js';
import { chatRunsHiddenFrom, type RunUses, usesOfRuns } from '../../sharing/lib/run-uses.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { FiringRunDto, LastRunDto, RoutineMonthDto, RunSentDto, RunWroteDto } from '../dto/routines.dto.js';
import type { Routine } from '../entities/routine.entity.js';
import { costOf, fileCount, FILES_COUNTED, type LaneRun, lanesAsOne, lineOf, problemOf, wordsOf } from '../lib/run-results.js';
import { RoutinePluginsService } from './routine-plugins.service.js';

/** A run is counted a moment after its end; one that still isn't after this long never will be. */
const COUNTED_WITHIN_MS = 10 * 60_000;
/** Read of a run's summary and error: more than a line of either shows. */
const READ_CHARS = 1000;
/** What it did through connected accounts, at most. */
const SENT_LISTED = 3;
/** A run that carries on one that moved starts within minutes of that one's end. */
const MOVED_WITHIN = '10 minutes';
/** How many times a run that moved, and moved again, is followed. */
const MOVES_FOLLOWED = 20;

/**
 * In SQL, for a run `r`: its cost in cents, null when its model has no price. A run says what it used
 * as it ends, and its row holds a zero until then. One whose runner went away never says it: it cost
 * what it was charged (contracts/spend.md, "Settling").
 */
const COST = `(CASE WHEN jsonb_typeof(r."usage"->'costCents') IS DISTINCT FROM 'number' THEN NULL
  WHEN (r."usage"->>'costCents')::float8 > 0 THEN (r."usage"->>'costCents')::float8
  ELSE COALESCE((SELECT s."spent_cents"::float8 FROM "run_spend" s WHERE s."run_id" = r."id" AND s."money"), 0) END)`;

/** Who asks about routines of one workspace. */
export interface RunsReader {
  actor: Actor;
  workspaceId: string;
  role: WorkspaceRole;
}

/** A run to describe, and who owns its routine now. */
export interface RoutineRun {
  id: string;
  ownerId: string;
}

/** A run as the reader sees it, and what it came to once it ended. */
export interface DescribedRun {
  run: FiringRunDto;
  wrote: RunWroteDto | null;
}

/** What a routine's newest finished run ended with, whole, and all that run had used. */
export interface LastWords {
  text: string;
  at: Date;
  uses: Omit<RunUses, 'unrecorded'>;
}

interface RunRow {
  id: string;
  status: RunStatus;
  kind: RunKind;
  task_id: string | null;
  chat_id: string | null;
  started_by: string;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  summary: string | null;
  error: string | null;
  in_deleted_chat: boolean;
  changed: number;
  counted: boolean;
  files: Array<Pick<RunFileChange, 'nodeId' | 'added' | 'removed'>> | null;
  missing: string[];
  changed_files: string[];
}

/** The run that carries on one that moved. */
interface CarriedOn {
  id: string;
  status: RunStatus;
  finishedAt: Date | null;
  /** The parts before it, from the first one on: it left them where they were. */
  left: string[];
}

/** The team folders, and the reader's view of them. */
interface Folders {
  teams: TeamRoot[];
  reader: Reader;
}

/**
 * How routines' runs went, for one reader (contracts/routines.md, "How its runs went"): the times
 * and state everyone who sees the routine sees, and what a run wrote, changed, sent and cost only as
 * far as they could open it themselves. Everything is read for all the runs asked about at once,
 * never run by run.
 */
@Injectable()
export class RoutineRunsService {
  private readonly query: RunQuery = (sql, params) => this.dataSource.query(sql, params);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly plugins: RoutinePluginsService,
  ) {}

  /** These runs, by id: one that moved to another place as the run that carries it on there. One that is gone is left out. */
  async describe(reader: RunsReader, runs: readonly RoutineRun[]): Promise<Map<string, DescribedRun>> {
    if (!runs.length) return new Map();
    const asked = await this.rows(reader.workspaceId, runs.map((run) => run.id));
    // Where it was, a run that moved was only stopped.
    const moved = await this.carriedOn(asked.filter((row) => row.status === 'stopped').map((row) => row.id));
    const now = (runId: string) => moved.get(runId)?.id ?? runId;
    const rows = moved.size ? [...asked.filter((row) => !moved.has(row.id)), ...(await this.rows(reader.workspaceId, [...moved.values()].map((run) => run.id)))] : asked;
    const [chats, tasks, costs] = await Promise.all([
      this.chatsRead(reader, rows.flatMap((row) => (row.chat_id ? [row.chat_id] : []))),
      this.tasks.runsSeen(reader.actor, reader.workspaceId, rows.flatMap((row) => (row.task_id ? [row.task_id] : []))),
      this.costs(rows.filter((row) => row.finished_at).map((row) => row.id), new Map([...moved.values()].map((run) => [run.id, run.left]))),
    ]);
    const viewer = { userId: reader.actor.userId, role: reader.role };
    // A deleted chat's runs are no one's to open, its person's included (RunsService.findForActor).
    const readable = new Set(
      rows
        .filter(
          (row) =>
            !row.in_deleted_chat &&
            opensRun({ kind: row.kind, taskId: row.task_id, startedBy: row.started_by }, viewer, {
              chatAccess: row.chat_id && chats.has(row.chat_id) ? 'view' : null,
              reachesTask: !!row.task_id && tasks.has(row.task_id),
            }),
        )
        .map((row) => row.id),
    );
    const ended = rows.filter((row) => row.finished_at);
    const folders = once(() => this.folders(reader));
    const [hidden, files, sent] = await Promise.all([
      this.hidden(reader, ended.filter((row) => readable.has(row.id) && (row.summary || row.error)), folders),
      this.files(reader, ended, folders),
      this.sent(reader, ended.map((row) => row.id)),
    ]);
    const owners = new Map(runs.map((run) => [now(run.id), run.ownerId]));
    const described = new Map(
      rows.map((row): [string, DescribedRun] => {
        const shown = readable.has(row.id) && !hidden.has(row.id);
        const seesCost = readable.has(row.id) || reader.role !== 'member' || owners.get(row.id) === viewer.userId;
        return [
          row.id,
          {
            run: {
              id: row.id,
              status: row.status,
              taskId: row.task_id && tasks.has(row.task_id) ? row.task_id : null,
              startedAt: row.started_at,
              finishedAt: row.finished_at,
              costCents: seesCost ? (costs.get(row.id) ?? null) : null,
              error: shown ? problemOf(row) : null,
              canRead: readable.has(row.id),
            },
            wrote: row.finished_at ? { line: shown ? lineOf(row.summary, row.status) : null, ...files.get(row.id)!, sent: sent.get(row.id) ?? [] } : null,
          },
        ];
      }),
    );
    return new Map(
      runs.flatMap((run) => {
        const found = described.get(now(run.id));
        return found ? [[run.id, found] as const] : [];
      }),
    );
  }

  /** Each routine's newest firing that started a run, by routine. */
  async lastRuns(reader: RunsReader, routines: ReadonlyArray<Pick<Routine, 'id' | 'ownerId'>>): Promise<Map<string, LastRunDto>> {
    // With lanes the runs are the results'; a firing whose lanes were all skipped started none.
    const rows: Array<{ routine_id: string; id: string; run_id: string | null; run_status: RunStatus | null; created_at: Date }> = await this.dataSource.query(
      `SELECT f.* FROM unnest($1::uuid[]) r("id")
       CROSS JOIN LATERAL (
         SELECT f."routine_id", f."id", f."run_id", f."run_status", f."created_at" FROM "routine_firings" f
         WHERE f."routine_id" = r."id" AND f."status" = 'started'
           AND (f."run_id" IS NOT NULL OR EXISTS (SELECT 1 FROM "routine_results" rr WHERE rr."firing_id" = f."id" AND rr."status" <> 'skipped'))
         ORDER BY f."created_at" DESC, f."id" DESC LIMIT 1
       ) f`,
      [routines.map((routine) => routine.id)],
    );
    const owners = new Map(routines.map((routine) => [routine.id, routine.ownerId]));
    const [runs, lanes] = await Promise.all([
      this.describe(reader, rows.flatMap((row) => (row.run_id ? [{ id: row.run_id, ownerId: owners.get(row.routine_id)! }] : []))),
      this.lanes(rows.filter((row) => !row.run_id).map((row) => row.id)),
    ]);
    return new Map(
      rows.flatMap((row) => {
        const described = row.run_id ? (runs.get(row.run_id) ?? { run: goneRun(row.run_id, row.run_status), wrote: null }) : null;
        const together = described ? { status: described.run.status, finishedAt: described.run.finishedAt } : lanesAsOne(lanes.get(row.id) ?? []);
        return together ? [[row.routine_id, { firingId: row.id, at: row.created_at, ...together, run: described?.run ?? null, wrote: described?.wrote ?? null }] as const] : [];
      }),
    );
  }

  /**
   * What a routine's newest finished run ended with, for a reader who may see it (`wrote.line`'s
   * rule): its agent's last message, or the start of it (the run's summary) when that isn't kept any
   * more. Null when they may not, or there is none. One with lanes has no one result.
   */
  async lastWords(reader: RunsReader, routine: Pick<Routine, 'id' | 'ownerId' | 'lanes'>): Promise<LastWords | null> {
    if (routine.lanes.length) return null;
    const rows: Array<{ id: string; at: Date; summary: string; whole: string | null; chat_id: string | null; task_root_id: string | null }> = await this.dataSource.query(
      `SELECT r."id", r."finished_at" AS "at", r."summary", r."chat_id", t."root_id" AS "task_root_id",
              (SELECT e."data"->>'text' FROM "run_events" e WHERE e."run_id" = r."id" AND e."type" = 'message.completed' ORDER BY e."seq" DESC LIMIT 1) AS "whole"
       FROM (SELECT * FROM "runs" WHERE "routine_id" = $1 AND "parent_run_id" IS NULL AND "status" = 'finished' AND "summary" IS NOT NULL ORDER BY "created_at" DESC LIMIT 1) r
       LEFT JOIN "task_ids" t ON r."kind" = 'task' AND t."workspace_id" = r."workspace_id" AND t."task_id" = upper(r."task_id")`,
      [routine.id],
    );
    const last = rows[0];
    if (!last || !(await this.describe(reader, [{ id: last.id, ownerId: routine.ownerId }])).get(last.id)?.wrote?.line) return null;
    const used = (await usesOfRuns(this.query, [last.id])).get(last.id);
    if (used?.unrecorded) return null;
    return {
      text: last.whole?.trim() || last.summary,
      at: last.at,
      uses: {
        roots: [...new Set([...(used?.roots ?? []), ...(last.task_root_id ? [last.task_root_id] : [])])],
        sources: used?.sources ?? [],
        accounts: used?.accounts ?? [],
        chats: [...new Set([...(used?.chats ?? []), ...(last.chat_id ? [last.chat_id] : [])])],
      },
    };
  }

  /**
   * A routine's runs since the month began (UTC), and what they cost: for its owner, the
   * workspace's owners and admins, and a member who can open every one of them. One with lanes
   * works in several folders, so a member never sees its cost.
   */
  async month(reader: RunsReader, routine: Routine, now: Date = new Date()): Promise<RoutineMonthDto> {
    const userId = reader.actor.userId;
    // What a member would have to open: the chats and tasks of the runs that aren't their own.
    const rows: Array<{ runs: number; cents: number | null; unpriced: boolean | null; chats: string[] | null; tasks: string[] | null; elsewhere: boolean | null }> = await this.dataSource.query(
      // One that moved is one run, though each of its parts cost something.
      `SELECT count(*) FILTER (WHERE r."parent_run_id" IS NULL AND p."moved_from" IS NULL)::int AS "runs", sum(${COST})::float8 AS "cents", bool_or(${COST} IS NULL) AS "unpriced",
              array_agg(DISTINCT r."chat_id") FILTER (WHERE r."parent_run_id" IS NULL AND r."started_by" <> $3 AND r."kind" <> 'task' AND r."chat_id" IS NOT NULL) AS "chats",
              array_agg(DISTINCT r."task_id") FILTER (WHERE r."parent_run_id" IS NULL AND r."started_by" <> $3 AND r."kind" = 'task' AND r."task_id" IS NOT NULL) AS "tasks",
              bool_or(r."parent_run_id" IS NULL AND r."started_by" <> $3 AND (CASE WHEN r."kind" = 'task' THEN r."task_id" ELSE r."chat_id"::text END) IS NULL) AS "elsewhere"
       FROM "runs" r LEFT JOIN "run_placements" p ON p."run_id" = r."id" WHERE r."routine_id" = $1 AND r."created_at" >= $2::timestamptz`,
      [routine.id, `${monthOf(now)}T00:00:00Z`, userId],
    );
    const { runs, cents, unpriced, ...others } = rows[0]!;
    const seesCost =
      reader.role !== 'member' ||
      routine.ownerId === userId ||
      (!routine.lanes.length && !others.elsewhere && (await this.opensAll(reader, routine, others.chats ?? [], others.tasks ?? [])));
    return { runs, costCents: seesCost ? costOf({ cents, unpriced: unpriced === true }) : null };
  }

  /** Whether a member opens every run of a routine: these chats and tasks, and the chat it posts in. */
  private async opensAll(reader: RunsReader, routine: Pick<Routine, 'action' | 'chatId'>, chatIds: readonly string[], taskIds: readonly string[]): Promise<boolean> {
    const own = routine.action.kind === 'chat' ? routine.chatId : undefined;
    if (own === null) return false;
    const all = own ? [...chatIds, own] : chatIds;
    const [chats, tasks] = await Promise.all([this.chatsRead(reader, all), this.tasks.runsSeen(reader.actor, reader.workspaceId, taskIds)]);
    return all.every((id) => chats.has(id)) && taskIds.every((id) => tasks.has(id));
  }

  // --- facts ------------------------------------------------------------------------------------

  /** For those of these runs that moved to another place, the run that carries each on (contracts/run-locations.md, "While it works: moving"), by the first one's id. */
  private async carriedOn(runIds: readonly string[]): Promise<Map<string, CarriedOn>> {
    const carried = new Map<string, CarriedOn>();
    /** The runs to look on from, each with the first one of its line. */
    let ends = new Map(runIds.map((id) => [id, id]));
    // Once for each time one of them moved, not once for each run.
    for (let moves = 0; ends.size && moves < MOVES_FOLLOWED; moves++) {
      const rows: Array<{ from: string; id: string; status: RunStatus; finished_at: Date | null }> = await this.dataSource.query(
        `SELECT m."id" AS "from", n.* FROM "runs" m CROSS JOIN LATERAL (
           SELECT n."id", n."status", n."finished_at" FROM "runs" n
           WHERE n."routine_id" = m."routine_id" AND n."created_at" BETWEEN m."created_at" AND COALESCE(m."finished_at", now()) + interval '${MOVED_WITHIN}'
             AND EXISTS (SELECT 1 FROM "run_placements" p WHERE p."run_id" = n."id" AND p."moved_from" = m."id")
           LIMIT 1
         ) n WHERE m."id" = ANY($1::uuid[])`,
        [[...ends.keys()]],
      );
      const next = new Map<string, string>();
      for (const row of rows) {
        const first = ends.get(row.from)!;
        carried.set(first, { id: row.id, status: row.status, finishedAt: row.finished_at, left: [...(carried.get(first)?.left ?? []), row.from] });
        if (row.status === 'stopped') next.set(row.id, first);
      }
      ends = next;
    }
    return carried;
  }

  private async rows(workspaceId: string, runIds: readonly string[]): Promise<RunRow[]> {
    const upTo = `'$[0 to ${FILES_COUNTED - 1}]'`;
    return this.dataSource.query(
      `SELECT r."id", r."status", r."kind", r."task_id", r."chat_id", r."started_by", r."created_at", r."started_at", r."finished_at",
              left(r."summary", ${READ_CHARS}) AS "summary", left(r."error", ${READ_CHARS}) AS "error", NOT ${notInDeletedChat('r."chat_id"')} AS "in_deleted_chat",
              CASE WHEN jsonb_typeof(r."changed_files") = 'array' THEN jsonb_array_length(r."changed_files") ELSE 0 END AS "changed",
              r."file_changes" IS NOT NULL AS "counted", r."file_changes"->'files' AS "files",
              jsonb_path_query_array(COALESCE(r."file_changes"->'missing', '[]'), ${upTo}) AS "missing",
              CASE WHEN r."file_changes" IS NULL THEN jsonb_path_query_array(r."changed_files", ${upTo}) ELSE '[]' END AS "changed_files"
       FROM "runs" r WHERE r."id" = ANY($1::uuid[]) AND r."workspace_id" = $2`,
      [[...new Set(runIds)], workspaceId],
    );
  }

  private chatsRead(reader: RunsReader, chatIds: readonly string[]): Promise<Set<string>> {
    return readableChats(this.query, reader.workspaceId, reader.actor.userId, chatIds);
  }

  /** What each run cost, with the parts it carries on (`left`), and the runs of the agents they started (and theirs); null when one has no price. */
  private async costs(runIds: readonly string[], left: ReadonlyMap<string, readonly string[]>): Promise<Map<string, number | null>> {
    const rows: Array<{ id: string; cents: number | null; unpriced: boolean }> = await this.dataSource.query(
      `SELECT COALESCE(r."root_run_id", r."id") AS "id", sum(${COST})::float8 AS "cents", bool_or(${COST} IS NULL) AS "unpriced"
       FROM "runs" r WHERE r."id" = ANY($1::uuid[]) OR r."root_run_id" = ANY($1::uuid[]) GROUP BY 1`,
      [runIds.flatMap((id) => [id, ...(left.get(id) ?? [])])],
    );
    const each = new Map(rows.map((row) => [row.id, row]));
    return new Map(
      runIds.map((id) => {
        const parts = [id, ...(left.get(id) ?? [])].flatMap((part) => each.get(part) ?? []);
        return [id, costOf({ cents: parts.reduce((sum, part) => sum + (part.cents ?? 0), 0), unpriced: parts.some((part) => part.unpriced) })];
      }),
    );
  }

  private async folders(reader: RunsReader): Promise<Folders> {
    const teams = await this.shareRoots.teams(reader.workspaceId);
    return { teams, reader: await this.shareRoots.reader(reader.workspaceId, reader.actor.userId, teams) };
  }

  /** Of these runs, all of them the reader's to open, the ones whose words draw on something they can't open. */
  private async hidden(reader: RunsReader, rows: readonly RunRow[], folders: () => Promise<Folders>): Promise<Set<string>> {
    if (!rows.length) return new Set();
    const userId = reader.actor.userId;
    const runs = rows.map((row) => ({ id: row.id, kind: row.kind, chatId: row.chat_id, startedBy: row.started_by }));
    const chatIds = runs.flatMap((run) => (run.kind !== 'task' && run.chatId ? [run.chatId] : []));
    const [open, files] = await Promise.all([chatIds.length ? folders() : null, this.shareRoots.chatFilesOf(chatIds)]);
    const [ofTasks, ofChats] = await Promise.all([
      taskRunsHiddenFrom(this.query, userId, runs),
      open
        ? chatRunsHiddenFrom(
            this.query,
            {
              userId,
              folders: (chatId) => withChatFiles(open.reader, (chatId && files.get(chatId)) || null),
              sources: () => this.sourceUses.reader(reader.workspaceId, userId),
              plugins: () => this.pluginUses.reader(reader.workspaceId, userId),
              chats: (ids) => this.chatsRead(reader, ids),
            },
            runs,
          )
        : new Set<string>(),
    ]);
    return new Set([...ofTasks, ...ofChats]);
  }

  /** How many files each run changed that the reader can open now, and their lines. */
  private async files(reader: RunsReader, rows: readonly RunRow[], folders: () => Promise<Folders>): Promise<Map<string, Pick<RunWroteDto, 'files' | 'added' | 'removed'>>> {
    const changed = rows.some((row) => row.changed > 0);
    const open = changed ? await folders() : null;
    const teams = open?.teams.filter((team) => open.reader.canOpen(team.rootId)) ?? [];
    const { actor, workspaceId } = reader;
    const work: WorkReader | null = open && {
      userId: actor.userId,
      signedIn: !actor.apiKey && !actor.run && !actor.connection,
      folders: open.reader,
      teamOfRoot: new Map(teams.map((team) => [team.rootId, team.id])),
      files: await filesNow(this.query, workspaceId, rows.flatMap((row) => row.files?.map((file) => file.nodeId) ?? []), teams.map((team) => team.rootId)),
    };
    const now = Date.now();
    return new Map(
      rows.map((row) => {
        const run: FileRun = { startedBy: row.started_by, createdAt: row.created_at, counted: row.counted ? { files: row.files ?? [], missing: row.missing } : null, changedFiles: row.changed_files };
        const shown = work && row.changed ? shownFiles(row.chat_id ?? '', run, work) : [];
        return [row.id, fileCount(shown, { counted: row.counted, recent: now - row.finished_at!.getTime() < COUNTED_WITHIN_MS, changed: row.changed })];
      }),
    );
  }

  /** What each run changed through connected accounts, from the actions log: the person's own runs, and accounts the reader sees whole. */
  private async sent(reader: RunsReader, runIds: readonly string[]): Promise<Map<string, RunSentDto[]>> {
    const sent = new Map<string, RunSentDto[]>();
    if (!runIds.length) return sent;
    const seen = await this.plugins.accounts.seenBy(reader.workspaceId, reader.actor.userId, reader.role);
    const rows: Array<{ run_id: string; provider: string; account_handle: string; summary: string }> = await this.dataSource.query(
      `SELECT r."id" AS "run_id", s."provider", s."account_handle", s."summary"
       FROM "runs" r CROSS JOIN LATERAL (
         SELECT c."id", c."provider", c."account_handle", c."summary", c."created_at" FROM "plugin_calls" c
         WHERE c."routine_id" = r."routine_id" AND c."created_at" >= r."created_at" AND c."created_at" <= r."finished_at" + interval '1 minute'
           AND c."run_id" = r."id" AND c."writes" AND c."outcome" IN ('ran', 'allowed') AND (c."user_id" = $2 OR c."account_id" = ANY($3::uuid[]))
         ORDER BY c."created_at" DESC, c."id" DESC LIMIT ${SENT_LISTED}
       ) s
       WHERE r."id" = ANY($1::uuid[]) ORDER BY s."created_at", s."id"`,
      [runIds, reader.actor.userId, seen.map((account) => account.id)],
    );
    for (const row of rows) sent.set(row.run_id, [...(sent.get(row.run_id) ?? []), { provider: row.provider, handle: row.account_handle, summary: wordsOf(row.summary) }]);
    return sent;
  }

  /** The lanes of these firings, by firing: one whose run moved with how the run that carries it on goes. */
  private async lanes(firingIds: readonly string[]): Promise<Map<string, LaneRun[]>> {
    const lanes = new Map<string, LaneRun[]>();
    if (!firingIds.length) return lanes;
    const rows: Array<{ firing_id: string; status: LaneRun['result']; run_id: string | null; run_status: RunStatus | null; finished_at: Date | null }> = await this.dataSource.query(
      `SELECT rr."firing_id", rr."status", rr."run_id", COALESCE(r."status", rr."run_status") AS "run_status", r."finished_at"
       FROM "routine_results" rr LEFT JOIN "runs" r ON r."id" = rr."run_id" WHERE rr."firing_id" = ANY($1::uuid[])`,
      [firingIds],
    );
    const moved = await this.carriedOn(rows.flatMap((row) => (row.run_id && row.run_status === 'stopped' ? [row.run_id] : [])));
    for (const row of rows) {
      const run = moved.get(row.run_id ?? '') ?? { status: row.run_status, finishedAt: row.finished_at };
      lanes.set(row.firing_id, [...(lanes.get(row.firing_id) ?? []), { result: row.status, runStatus: run.status, finishedAt: run.finishedAt }]);
    }
    return lanes;
  }
}

/** A run whose row is gone: what its firing kept of it. */
export const goneRun = (id: string, status: string | null): FiringRunDto => ({
  id,
  status: status ?? 'queued',
  taskId: null,
  startedAt: null,
  finishedAt: null,
  costCents: null,
  error: null,
  canRead: false,
});

/** The same promise for everyone who asks. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null;
  return () => (made ??= make());
}
