import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { InstructionLayers } from '../../agent-files/services/instruction-layers.service.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { AppError } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { GOING_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { ModelHttpError, postStream } from '../../search-answers/lib/model-http.js';
import { describeRefusal, modelRequest, ModelStreamReader, type ModelTarget } from '../../search-answers/lib/model-stream.js';
import type { Prompt } from '../../search-answers/lib/prompt.js';
import { type AnswerModel, AnswerModelsService } from '../../search-answers/services/answer-models.service.js';
import { chargeFor, worstCase } from '../../search-answers/services/search-answers.service.js';
import { type ChatWords, hiddenBy, hiddenChats, messageUses, newsHiddenBy, readerOfMessage, unplacedNews } from '../../sharing/lib/hidden-parts.js';
import type { SourceUse } from '../../sharing/lib/source-uses.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { parseTaskFile } from '../../tasks/lib/task-file.js';
import { TaskStorageService } from '../../tasks/services/task-storage.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import type { Evidence } from '../lib/audience.js';
import { type ExtractCandidate, extractInput, extractSystem, EXTRACTION_SCHEMA, parseExtractOutput, type PromptMemoryFile, type PromptMessage } from '../lib/extract-prompt.js';
import { describePlace, holdToPlace, type ProjectPlace, type TeamPlace, type Touched, whereTheWorkWas, type WorkPlace } from '../lib/where-work-was.js';
import { MemoryAudienceService } from './memory-audience.service.js';
import { MemoryIndexService } from './memory-index.service.js';
import { MemorySettingsService } from './memory-settings.service.js';
import { OTTERFLO_AGENT } from './memory-storage.service.js';
import { type SaveResult, MemoryWriterService } from './memory-writer.service.js';

/** How often each API instance looks for windows that are due (the routines' tick). */
export const TICK_MS = 15_000;
/** Windows claimed per tick. */
const CLAIM_BATCH = 10;
/** A claimed window comes back after this long if its instance stopped in the middle. */
const LEASE_SECONDS = 10 * 60;
/** A window whose chat or task has a run at work fires this long after it ends. */
const BUSY_SECONDS = 2 * 60;
/** A window that keeps failing (not for money, not for storage being down) goes after this many tries. */
const MAX_ATTEMPTS = 5;

/** What one call reads at most (contracts/memory.md, "What the model reads"). */
export const SLICE_MESSAGES = 60;
export const SLICE_CHARS = 48_000;
export const PEOPLE_PER_WINDOW = 3;
export const MEMORY_FACTS = 120;
export const MEMORY_CHARS = 12_000;
export const INSTRUCTION_CHARS = 2_000;
/** The call (contracts/memory.md, "The model and the call"). */
export const EXTRACT_MAX_TOKENS = 1024;
export const EXTRACT_TIMEOUT_MS = 60_000;
/** Saves per window: personal, and everything else (contracts/memory.md, "After the model", 8). */
export const PERSONAL_CAP = 5;
export const OTHER_CAP = 5;

const missingTable = (error: unknown) => (error as { driverError?: { code?: string }; code?: string })?.driverError?.code === '42P01';

/** A claimed window. */
interface WindowRow {
  workspace_id: string;
  key: string;
  chat_id: string | null;
  task_id: string | null;
  opened_at: Date;
  attempts: number;
  retry_tomorrow: boolean;
}

/** One item of a slice, as the people in it read it. */
interface SliceItem {
  ref: string;
  /** For sources: `chat:<chat>/<message>`, `comment:<id>`, `run:<id>`, `task:<id>`. */
  source: string;
  by: string;
  role: 'person' | 'agent';
  at: Date;
  text: string;
  /** The person (a message's author, a run's person). */
  userId: string | null;
  runId: string | null;
  /** Share roots it drew on, and what only some may see. */
  roots: string[];
  chats: string[];
  personal: boolean;
  restricted: boolean;
  dataLooks: boolean;
  /** Whether each person may read it: filled per person. */
  shownTo: (userId: string) => Promise<boolean>;
}

/** A window's slice: what changed since the watermark, and how the window is placed. */
interface Slice {
  workspaceId: string;
  chatId: string | null;
  taskId: string | null;
  items: SliceItem[];
  /** The latest time read: the watermark moves to it. */
  until: Date;
  place: WorkPlace;
  /** Where it was said: a task's team root, or the chat's readers now. */
  said: Evidence['said'];
  /** "chat \"Launch timing\" · readers: …" for the prompt. */
  where: string;
  /** The task's team, charged with the task's runs. */
  teamId: string | null;
  people: Array<{ userId: string; name: string }>;
}

/** Counts of one window's calls (memory_extractions.counts, no text). */
type Counts = Record<string, number>;

type Outcome = 'done' | 'busy' | 'money' | 'gone';

/**
 * Memory's extraction (contracts/memory.md, "Extraction"): every TICK_MS each API instance claims
 * the windows that are due (`FOR UPDATE SKIP LOCKED`), reads what changed since the watermark as
 * each person in it may read it, works out where the work was, and asks the workspace's fast
 * model, once per person, what is worth remembering. Each candidate then goes through the writer
 * (Never stored, the audience rule, dedupe, tombstones, the scope's mode). `tick(now)` is public,
 * so tests drive the clock.
 */
@Injectable()
export class MemoryExtractionService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MemoryExtractionService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<unknown> | null = null;
  private warnedMissing = false;
  private readonly perPersonPerDay: number;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: MemorySettingsService,
    private readonly index: MemoryIndexService,
    private readonly writer: MemoryWriterService,
    private readonly audience: MemoryAudienceService,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly layers: InstructionLayers,
    private readonly models: AnswerModelsService,
    private readonly ledger: LedgerService,
    private readonly taskStorage: TaskStorageService,
    @InjectEnv() env: Env,
  ) {
    this.perPersonPerDay = env.MEMORY_EXTRACTIONS_PER_PERSON_PER_DAY;
  }

  onApplicationBootstrap(): void {
    if (!this.settings.serverEnabled) return;
    // Tests drive the clock with tick(now).
    if (process.env.NODE_ENV === 'test' && process.env.MEMORY_EXTRACTION_TICK !== 'true') return;
    this.timer = setInterval(() => {
      if (this.ticking) return;
      this.ticking = this.tick()
        .catch((error: unknown) => {
          if (missingTable(error)) {
            if (!this.warnedMissing) this.logger.warn('Memory: the tables are not there yet; run the migrations.');
            this.warnedMissing = true;
            return;
          }
          this.logger.warn(`Memory extraction: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.ticking = null;
        });
    }, TICK_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.ticking;
  }

  /** Claims the windows due at `now` and reads each. Returns the keys it read. */
  async tick(now: Date = new Date()): Promise<string[]> {
    const claimed: WindowRow[] = await this.db.query(
      `UPDATE "memory_pending" p SET "fire_at" = $1::timestamptz + make_interval(secs => $3), "attempts" = p."attempts" + 1
       WHERE (p."workspace_id", p."key") IN (
         SELECT "workspace_id", "key" FROM "memory_pending" WHERE "fire_at" <= $1 ORDER BY "fire_at" LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING p."workspace_id", p."key", p."chat_id", p."task_id", p."opened_at", p."attempts", p."retry_tomorrow"`,
      [now, CLAIM_BATCH, LEASE_SECONDS],
    );
    const rows = (Array.isArray(claimed[0]) ? claimed[0] : claimed) as WindowRow[];
    const read: string[] = [];
    for (const row of rows) {
      let outcome: Outcome;
      try {
        outcome = await this.fire(row, now);
      } catch (error) {
        this.logger.warn(`Memory window ${row.key}: ${error instanceof Error ? error.message : String(error)}`);
        // It comes back in a minute; one that keeps failing goes.
        if (row.attempts >= MAX_ATTEMPTS) await this.close(row);
        else await this.db.query(`UPDATE "memory_pending" SET "fire_at" = $3::timestamptz + interval '1 minute' WHERE "workspace_id" = $1 AND "key" = $2`, [row.workspace_id, row.key, now]);
        continue;
      }
      read.push(row.key);
      await this.after(row, outcome, now);
    }
    return read;
  }

  /** What a window's outcome does to it: gone, back in a little while, or once the next day. */
  private async after(row: WindowRow, outcome: Outcome, now: Date): Promise<void> {
    if (outcome === 'busy') {
      await this.db.query(`UPDATE "memory_pending" SET "fire_at" = $3::timestamptz + make_interval(secs => $4) WHERE "workspace_id" = $1 AND "key" = $2`, [
        row.workspace_id,
        row.key,
        now,
        BUSY_SECONDS,
      ]);
      return;
    }
    if (outcome === 'money' && !row.retry_tomorrow) {
      await this.db.query(
        `UPDATE "memory_pending" SET "fire_at" = $3::timestamptz + interval '1 day', "retry_tomorrow" = true WHERE "workspace_id" = $1 AND "key" = $2 AND "attempts" = $4`,
        [row.workspace_id, row.key, now, row.attempts],
      );
      return;
    }
    await this.close(row, now);
  }

  /** Closes a window, unless activity came while it was read: then it stays, opened again now. */
  private async close(row: WindowRow, now: Date = new Date()): Promise<void> {
    const deleted: unknown[] = await this.db.query(`DELETE FROM "memory_pending" WHERE "workspace_id" = $1 AND "key" = $2 AND "attempts" = $3 RETURNING 1`, [row.workspace_id, row.key, row.attempts]);
    const gone = (Array.isArray(deleted[0]) ? deleted[0] : deleted) as unknown[];
    if (!gone.length) await this.db.query(`UPDATE "memory_pending" SET "opened_at" = $3 WHERE "workspace_id" = $1 AND "key" = $2`, [row.workspace_id, row.key, now]);
  }

  /** Reads one window. */
  private async fire(row: WindowRow, now: Date): Promise<Outcome> {
    const workspace = await this.settings.workspace(row.workspace_id);
    if (!workspace.enabled || !workspace.learn) {
      this.logger.debug(`Memory window ${row.key}: learning is off`);
      return 'gone';
    }
    if (await this.working(row)) return 'busy';
    const watermark = await this.watermark(row);
    const slice = row.chat_id ? await this.chatSlice(row.workspace_id, row.chat_id, watermark) : await this.taskSlice(row.workspace_id, row.task_id!, watermark);
    if (!slice) {
      this.logger.debug(`Memory window ${row.key}: its chat or task is gone`);
      return 'gone';
    }
    if (!slice.items.length) {
      this.logger.debug(`Memory window ${row.key}: nothing new since it was last read`);
      return 'done';
    }
    const caps = { personal: PERSONAL_CAP, other: OTHER_CAP };
    let money = false;
    for (const person of slice.people) {
      const result = await this.extractFor(slice, person, caps, now);
      if (result === 'money') money = true;
    }
    // A call refused for money moves nothing: the window fires again the next day, once.
    if (money) return 'money';
    await this.moveWatermark(row, slice.until);
    return 'done';
  }

  /** A run at work in the chat or on the task: not while working. */
  private async working(row: WindowRow): Promise<boolean> {
    const rows: unknown[] = row.chat_id
      ? await this.db.query(`SELECT 1 FROM "runs" WHERE "chat_id" = $1 AND "status" = ANY($2::text[]) LIMIT 1`, [row.chat_id, GOING_RUN_STATUSES])
      : await this.db.query(`SELECT 1 FROM "runs" WHERE "workspace_id" = $1 AND "task_id" = $2 AND "status" = ANY($3::text[]) LIMIT 1`, [row.workspace_id, row.task_id, GOING_RUN_STATUSES]);
    return rows.length > 0;
  }

  private async watermark(row: WindowRow): Promise<Date> {
    const rows: Array<{ read_until: Date }> = await this.db.query(`SELECT "read_until" FROM "memory_watermarks" WHERE "workspace_id" = $1 AND "key" = $2`, [row.workspace_id, row.key]);
    return rows[0]?.read_until ? new Date(rows[0].read_until) : new Date(0);
  }

  private async moveWatermark(row: WindowRow, until: Date): Promise<void> {
    await this.db.query(
      `INSERT INTO "memory_watermarks" ("workspace_id", "key", "chat_id", "task_id", "read_until", "updated_at") VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT ("workspace_id", "key") DO UPDATE SET "read_until" = GREATEST("memory_watermarks"."read_until", EXCLUDED."read_until"), "updated_at" = now()`,
      [row.workspace_id, row.key, row.chat_id, row.task_id, until],
    );
  }

  // --- slices ----------------------------------------------------------------------------------

  /** The workspace's teams and projects, for where the work was. */
  private async places(workspaceId: string): Promise<{ teams: TeamPlace[]; projects: ProjectPlace[] }> {
    const [teams, projects] = await Promise.all([
      this.db.query(`SELECT "id", "root_id", "name", "is_general" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ id: string; root_id: string; name: string; is_general: boolean }>>,
      this.db.query(`SELECT "id", "root_id", "path", "name" FROM "project_index" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ id: string; root_id: string; path: string; name: string }>>,
    ]);
    return {
      teams: teams.map((team) => ({ teamId: team.id, rootId: team.root_id, name: team.name, general: team.is_general })),
      projects: projects.map((project) => ({ projectId: project.id, rootId: project.root_id, folder: project.path, name: project.name })),
    };
  }

  /** Whose accounts plugin uses are: a person's own (Each person included), or the workspace's. */
  private async accountOwners(accountIds: readonly string[]): Promise<Map<string, string | null>> {
    if (!accountIds.length) return new Map();
    const rows: Array<{ id: string; owner_user_id: string | null }> = await this.db.query(`SELECT "id", "owner_user_id" FROM "plugin_accounts" WHERE "id" = ANY($1::uuid[])`, [[...new Set(accountIds)]]);
    return new Map(rows.map((row) => [row.id, row.owner_user_id]));
  }

  /**
   * A chat's slice (contracts/memory.md, "What the model reads"): its messages since the watermark,
   * oldest first, at most 60 and 48,000 characters (the newest kept), each shown to a person as
   * their chat shows it: an agent's message hidden from someone who can't open what it used.
   */
  private async chatSlice(workspaceId: string, chatId: string, since: Date): Promise<Slice | null> {
    const chats: Array<{ title: string | null; deleted_at: Date | null }> = await this.db.query(`SELECT "title", "deleted_at" FROM "chats" WHERE "id" = $1 AND "workspace_id" = $2`, [chatId, workspaceId]);
    const chat = chats[0];
    if (!chat || chat.deleted_at) return null;
    const rows: Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      attachments: Array<{ rootId?: string; myFile?: unknown; chatFile?: unknown }> | null;
      author_name: string;
      author_agent: { id: string; name: string } | null;
      author_user_id: string | null;
      source_roots: string[] | null;
      source_uses: string[] | null;
      plugin_uses: string[] | null;
      source_chats: string[] | null;
      run_id: string | null;
      created_at: Date;
    }> = await this.db.query(
      `SELECT "id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "source_roots", "source_uses", "plugin_uses", "source_chats", "run_id", "created_at"
       FROM "chat_messages" WHERE "chat_id" = $1 AND "role" IN ('user', 'assistant') AND date_trunc('milliseconds', "created_at") > $2
         -- A message sent while an agent worked counts once it's in the conversation: never once its sender took it back.
         AND "delivery_state" IS DISTINCT FROM 'removed'
       ORDER BY "created_at" DESC, "id" DESC LIMIT $3`,
      [chatId, since, SLICE_MESSAGES],
    );
    // The newest kept within the characters.
    const kept: typeof rows = [];
    let chars = 0;
    for (const row of rows) {
      chars += row.content.length;
      if (chars > SLICE_CHARS && kept.length) break;
      kept.push(row);
    }
    kept.reverse();
    // Nothing since the watermark: a run that ended after the last read opened the window again.
    // Nothing to read, and the window closes (`fire`).
    if (!kept.length) {
      return { workspaceId, chatId, taskId: null, items: [], until: since, place: { kind: 'none' }, said: { kind: 'chat', readers: [] }, where: '', teamId: null, people: [] };
    }
    const readers = await this.audience.chatReaders(chatId);
    const owners = await this.accountOwners(kept.flatMap((row) => row.plugin_uses ?? []));
    const teams = await this.shareRoots.teams(workspaceId);
    const sources = await this.sourceUses.sources(workspaceId);
    const wordsOf = (row: (typeof kept)[number]): ChatWords => ({ role: row.role, content: row.content, authorAgent: row.author_agent, sourceRoots: row.source_roots, sourceUses: row.source_uses, pluginUses: row.plugin_uses, sourceChats: row.source_chats });
    // An agent's message from before its folders, or its data sources, were kept with it, and news from a folder from
    // before that was, drew on all its person can open, or query, now: as the chat counts it.
    const legacyRoots = new Map<string, readonly string[]>();
    const legacyUses = new Map<string, readonly SourceUse[]>();
    for (const row of kept) {
      const person = row.role === 'assistant' || unplacedNews(wordsOf(row)) ? row.author_user_id : null;
      if (!person) continue;
      if (!row.source_roots && !legacyRoots.has(person)) legacyRoots.set(person, await this.shareRoots.rootsOf(workspaceId, person, teams));
      if (!row.source_uses && !legacyUses.has(person)) legacyUses.set(person, await this.sourceUses.personUses(workspaceId, person, sources));
    }
    const legacyOf = (row: (typeof kept)[number]) => legacyRoots.get(row.author_user_id ?? '') ?? [];
    const rootsOf = (row: (typeof kept)[number]) => row.source_roots ?? (row.role === 'assistant' || unplacedNews(wordsOf(row)) ? legacyOf(row) : []);
    const usesOf = (row: (typeof kept)[number]) => messageUses(row.source_uses, (row.role === 'assistant' && legacyUses.get(row.author_user_id ?? '')) || []);
    const readerCache = new Map<string, Promise<(row: (typeof kept)[number]) => boolean>>();
    const shownFor = (userId: string) => {
      if (!readerCache.has(userId)) {
        readerCache.set(
          userId,
          (async () => {
            const reader = await this.shareRoots.reader(workspaceId, userId, teams, chatId);
            const sourceReader = await this.sourceUses.reader(workspaceId, userId, sources);
            const plugins = await this.pluginUses.reader(workspaceId, userId);
            const readable = await readableChats((sql, params) => this.db.query(sql, params), workspaceId, userId, kept.flatMap((row) => row.source_chats ?? []));
            return (row: (typeof kept)[number]) => {
              if (row.role !== 'assistant') return !newsHiddenBy(wordsOf(row), legacyOf(row), reader, sourceReader, plugins, readable);
              const as = readerOfMessage({ role: row.role, authorUserId: row.author_user_id, runId: row.run_id, sourceChats: row.source_chats }, reader, userId);
              if (hiddenBy(rootsOf(row), usesOf(row), as, sourceReader, { accounts: row.plugin_uses ?? [], reader: plugins })) return false;
              return !hiddenChats(row.source_chats, readable).length;
            };
          })(),
        );
      }
      return readerCache.get(userId)!;
    };
    const items: SliceItem[] = kept.map((row, i) => {
      const attachments = row.attachments ?? [];
      const accounts = row.plugin_uses ?? [];
      const dataLooks = usesOf(row).length > 0;
      return {
        ref: `m${i + 1}`,
        source: `chat:${chatId}/${row.id}`,
        by: row.role === 'assistant' ? `${row.author_agent?.name ?? 'An agent'} for ${row.author_name}` : row.author_name,
        role: row.role === 'assistant' ? 'agent' : 'person',
        at: new Date(row.created_at),
        text: row.content,
        userId: row.author_user_id,
        runId: row.run_id,
        roots: [...rootsOf(row), ...attachments.map((attachment) => attachment.rootId).filter((root): root is string => !!root)],
        chats: row.source_chats ?? [],
        // Someone's own account, a file in their Private, a data source look: only its person may see where it came from.
        personal: accounts.some((account) => owners.get(account)) || attachments.some((attachment) => !!attachment.myFile) || dataLooks,
        restricted: accounts.some((account) => owners.has(account) && !owners.get(account)),
        dataLooks,
        shownTo: async (userId: string) => (await shownFor(userId))(row),
      };
    });
    // Where the work was: what the window's runs touched (never what was loaded at their start), and the attachments;
    // not what a card's answer or news in the chat is about.
    const runIds = [...new Set(kept.map((row) => row.run_id).filter((id): id is string => !!id))];
    const touchedRows: Array<{ roots: string[] }> = runIds.length
      ? await this.db.query(`SELECT "roots" FROM "run_roots" WHERE "run_id" = ANY($1::uuid[]) AND "seq" > 0`, [runIds])
      : [];
    const attached = kept.filter((row) => row.role !== 'assistant').flatMap((row) => row.attachments ?? []);
    const touched: Touched[] = [...touchedRows.flatMap((row) => row.roots), ...attached.flatMap(({ rootId }) => rootId || [])].map((rootId) => ({ rootId }));
    const { teams: teamPlaces, projects } = await this.places(workspaceId);
    const place = whereTheWorkWas(touched, teamPlaces, projects);
    const names = await this.names(readers);
    return {
      workspaceId,
      chatId,
      taskId: null,
      items,
      until: new Date(kept.at(-1)!.created_at),
      place,
      said: { kind: 'chat', readers },
      where: `chat "${chat.title ?? 'New chat'}" · readers: ${readers.map((id) => names.get(id) ?? 'someone').join(', ')} · the work was in: ${describePlace(place)}`,
      teamId: null,
      people: await this.peopleOf(workspaceId, items),
    };
  }

  /**
   * A task's slice: its title and description as they are now, the comments since, and each run
   * that ended since with its summary. A run that drew on someone's own account is theirs alone.
   */
  private async taskSlice(workspaceId: string, taskId: string, since: Date): Promise<Slice | null> {
    const tasks: Array<{ node_id: string; root_id: string; path: string; title: string; team_id: string | null }> = await this.db.query(
      `SELECT t."node_id", t."root_id", t."path", t."title", tm."id" AS "team_id" FROM "task_index" t
       LEFT JOIN "teams" tm ON tm."root_id" = t."root_id" AND tm."workspace_id" = t."workspace_id"
       LEFT JOIN "task_ids" own ON own."workspace_id" = t."workspace_id" AND own."task_id" = t."task_id"
       WHERE t."workspace_id" = $1 AND t."task_id" = $2 ORDER BY COALESCE(own."node_id" = t."node_id", false) DESC LIMIT 1`,
      [workspaceId, taskId],
    );
    const task = tasks[0];
    if (!task) return null;
    const [comments, runs] = await Promise.all([
      this.db.query(
        `SELECT "id", "content", "author_name", "author_agent", "author_user_id", "run_id", "created_at" FROM "task_comments"
         WHERE "workspace_id" = $1 AND "task_id" = $2 AND date_trunc('milliseconds', "created_at") > $3 ORDER BY "created_at" DESC LIMIT $4`,
        [workspaceId, taskId, since, SLICE_MESSAGES],
      ) as Promise<Array<{ id: string; content: string; author_name: string; author_agent: { name: string } | null; author_user_id: string | null; run_id: string | null; created_at: Date }>>,
      this.db.query(
        `SELECT r."id", r."summary", r."agent", r."started_by", r."finished_at", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name",
                (SELECT COALESCE(array_agg(DISTINCT p."id"), '{}') FROM "run_roots" rr, unnest(rr."plugins") AS p("id") WHERE rr."run_id" = r."id") AS "plugins"
         FROM "runs" r LEFT JOIN "users" u ON u."id" = r."started_by"
         WHERE r."workspace_id" = $1 AND r."task_id" = $2 AND date_trunc('milliseconds', r."finished_at") > $3 AND r."status" IN ('finished', 'failed', 'stopped')
         ORDER BY r."finished_at" DESC LIMIT $4`,
        [workspaceId, taskId, since, SLICE_MESSAGES],
      ) as Promise<Array<{ id: string; summary: string | null; agent: { name?: string } | null; started_by: string; finished_at: Date; person_name: string | null; plugins: string[] }>>,
    ]);
    const owners = await this.accountOwners(runs.flatMap((run) => run.plugins));
    const runOf = new Map(runs.map((run) => [run.id, run]));
    // A run that drew on someone's own account (Each person included) is theirs alone: its words, and its comments.
    const ownersOfRun = (runId: string | null) => (runId ? (runOf.get(runId)?.plugins ?? []).map((account) => owners.get(account)).filter((owner): owner is string => !!owner) : []);
    const restrictedRun = (runId: string | null) => (runId ? (runOf.get(runId)?.plugins ?? []).some((account) => owners.has(account) && !owners.get(account)) : false);
    const shown = (runId: string | null) => async (userId: string) => ownersOfRun(runId).every((owner) => owner === userId);

    const items: Array<Omit<SliceItem, 'ref'>> = [];
    let description = '';
    try {
      const storage = await this.taskStorage.forIndex(workspaceId, task.root_id);
      const content = await storage.files.readContent(task.node_id, undefined, { maxBytes: 256 * 1024 });
      description = parseTaskFile(content.bytes.toString('utf8'), task.path.split('/').at(-1) ?? '').description;
    } catch {
      description = '';
    }
    const hasNews = comments.length > 0 || runs.length > 0;
    if (!hasNews) return { ...this.emptyTask(workspaceId, taskId, task), items: [] };
    items.push({
      source: `task:${taskId}`,
      by: 'The task',
      role: 'person',
      at: new Date(Math.min(...[...comments.map((c) => new Date(c.created_at).getTime()), ...runs.map((r) => new Date(r.finished_at).getTime())])),
      text: `${taskId} ${task.title}\n\n${description}`.slice(0, 8_000),
      userId: null,
      runId: null,
      roots: [],
      chats: [],
      personal: false,
      restricted: false,
      dataLooks: false,
      shownTo: async () => true,
    });
    for (const comment of comments) {
      items.push({
        source: `comment:${comment.id}`,
        by: comment.author_agent ? `${comment.author_agent.name} for ${comment.author_name}` : comment.author_name,
        role: comment.author_agent ? 'agent' : 'person',
        at: new Date(comment.created_at),
        text: comment.content,
        userId: comment.author_user_id,
        runId: comment.run_id,
        roots: [],
        chats: [],
        personal: ownersOfRun(comment.run_id).length > 0,
        restricted: restrictedRun(comment.run_id),
        dataLooks: false,
        shownTo: shown(comment.run_id),
      });
    }
    for (const run of runs) {
      if (!run.summary?.trim()) continue;
      items.push({
        source: `run:${run.id}`,
        by: `${run.agent?.name ?? 'An agent'} for ${run.person_name ?? 'someone'}`,
        role: 'agent',
        at: new Date(run.finished_at),
        text: run.summary,
        userId: run.started_by,
        runId: run.id,
        roots: [],
        chats: [],
        personal: ownersOfRun(run.id).length > 0,
        restricted: restrictedRun(run.id),
        dataLooks: false,
        shownTo: shown(run.id),
      });
    }
    const sorted = items.sort((a, b) => a.at.getTime() - b.at.getTime());
    let chars = 0;
    const kept: typeof sorted = [];
    for (const item of [...sorted].reverse()) {
      chars += item.text.length;
      if (chars > SLICE_CHARS && kept.length) break;
      kept.push(item);
    }
    kept.reverse();
    const withRefs: SliceItem[] = kept.map((item, i) => ({ ...item, ref: `m${i + 1}` }));
    const { teams, projects } = await this.places(workspaceId);
    const place = whereTheWorkWas([{ rootId: task.root_id, path: task.path }], teams, projects);
    return {
      ...this.emptyTask(workspaceId, taskId, task),
      items: withRefs,
      until: new Date(Math.max(...kept.map((item) => item.at.getTime()))),
      place,
      where: `task ${taskId} "${task.title}" · seen by: its team folder · the work was in: ${describePlace(place)}`,
      people: await this.peopleOf(workspaceId, withRefs),
    };
  }

  private emptyTask(workspaceId: string, taskId: string, task: { root_id: string; team_id: string | null }): Slice {
    return {
      workspaceId,
      chatId: null,
      taskId,
      items: [],
      until: new Date(0),
      place: { kind: 'none' },
      said: { kind: 'task', rootId: task.root_id },
      where: '',
      teamId: task.team_id,
      people: [],
    };
  }

  /** The people of a slice, latest first, at most 3, who are still members. */
  private async peopleOf(workspaceId: string, items: readonly SliceItem[]): Promise<Array<{ userId: string; name: string }>> {
    const order: string[] = [];
    for (const item of [...items].reverse()) if (item.userId && !order.includes(item.userId)) order.push(item.userId);
    if (!order.length) return [];
    const rows: Array<{ user_id: string; name: string | null; email: string }> = await this.db.query(
      `SELECT m."user_id", u."name", u."email" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id" WHERE m."workspace_id" = $1 AND m."user_id" = ANY($2::uuid[])`,
      [workspaceId, order],
    );
    const byId = new Map(rows.map((row) => [row.user_id, row.name?.trim() || row.email]));
    return order.filter((id) => byId.has(id)).slice(0, PEOPLE_PER_WINDOW).map((userId) => ({ userId, name: byId.get(userId)! }));
  }

  private async names(userIds: readonly string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows: Array<{ id: string; name: string | null; email: string }> = await this.db.query(`SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`, [[...userIds]]);
    return new Map(rows.map((row) => [row.id, row.name?.trim() || row.email]));
  }

  // --- one call --------------------------------------------------------------------------------

  /**
   * One person's call: the slice as they read it, the memories and instructions in scope, the
   * model's candidates, each through the writer. `money` when a budget or cap refused the call.
   */
  private async extractFor(slice: Slice, person: { userId: string; name: string }, caps: { personal: number; other: number }, now: Date): Promise<'done' | 'skipped' | 'money'> {
    const visible: SliceItem[] = [];
    for (const item of slice.items) if (await item.shownTo(person.userId)) visible.push(item);
    if (!visible.some((item) => item.role === 'person' || item.userId === person.userId)) return 'skipped';
    if (await this.overDailyCap(person.userId, now)) {
      this.logger.debug(`Memory window for ${person.userId}: today's extractions are used up`);
      return 'skipped';
    }

    let model: AnswerModel;
    try {
      model = await this.models.resolve(slice.workspaceId, person.userId);
    } catch (error) {
      // No model (or none this person may use): learning is off for now; spend refusals wait for tomorrow.
      if (error instanceof AppError && (error.code === 'plan_limit' || error.code === 'unavailable')) return 'money';
      this.logger.debug(`Memory window for ${person.userId}: no model (${error instanceof Error ? error.message : String(error)})`);
      return 'skipped';
    }

    const prompt = await this.prompt(slice, person, visible, now);
    // Its worst case: the prompt's bytes ÷ 3 as input tokens, and 1,024 output tokens, as an answer's.
    const { worstCents, priced } = worstCase(model, prompt, now);
    const id = randomUUID();
    try {
      await this.ledger.holdAnswer({
        answerId: id,
        workspaceId: slice.workspaceId,
        userId: person.userId,
        parentId: null,
        model: model.model,
        month: monthOf(now),
        included: model.included,
        worstCents,
        priced,
        memory: { teamId: slice.teamId, chatId: slice.chatId, taskId: slice.taskId },
      });
    } catch (error) {
      // A budget or cap without room: skipped quietly, and tried once the next day.
      if (error instanceof AppError) return 'money';
      throw error;
    }
    const counts: Counts = { calls: 1, candidates: 0, saved: 0, suggested: 0, kept_personal: 0, known: 0 };
    let target: ModelTarget | null = model.target;
    let release: (() => Promise<void>) | null = null;
    if (model.cloud) {
      try {
        ({ target, release } = await this.models.mintCloud({ id, workspaceId: slice.workspaceId, userId: person.userId }, model, worstCents));
      } catch (error) {
        await this.ledger.settleAnswer(id, { status: 'failed', chargeCents: 0, costCents: null, inputTokens: 0, outputTokens: 0 }, 'memory_extractions');
        if (error instanceof AppError) return 'money';
        throw error;
      }
    }
    let text = '';
    try {
      text = await this.call(id, model, target!, prompt, worstCents, now, counts);
    } finally {
      if (release) await release().catch(() => undefined);
    }
    const parsed = text ? parseExtractOutput(text, new Set(visible.map((item) => item.ref))) : null;
    if (!parsed) {
      counts.dropped_output = 1;
    } else {
      counts.candidates = parsed.candidates.length;
      counts.dropped_shape = parsed.dropped;
      for (const candidate of parsed.candidates) await this.consider(slice, person, visible, candidate, caps, counts);
    }
    await this.db.query(`UPDATE "memory_extractions" SET "counts" = $2 WHERE "id" = $1`, [id, JSON.stringify(counts)]).catch(() => undefined);
    return 'done';
  }

  /** The call, settled once it ends; its text, or '' when it failed. */
  private async call(id: string, model: AnswerModel, target: ModelTarget, prompt: Prompt, worstCents: number, now: Date, counts: Counts): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS);
    const reader = new ModelStreamReader(target.api);
    let called = false;
    let refused = false;
    let failed = false;
    let text = '';
    try {
      const request = modelRequest(target, prompt, EXTRACT_MAX_TOKENS, { json: { name: 'memory_candidates', schema: EXTRACTION_SCHEMA } });
      called = true;
      const response = await postStream(request.url, request.headers, request.body, { signal: controller.signal, allowPrivate: model.allowPrivate, headersTimeoutMs: EXTRACT_TIMEOUT_MS });
      if (response.status < 200 || response.status >= 300) {
        refused = true;
        failed = true;
        // What the provider said, never a key: a refused call is otherwise invisible.
        const body = await response.text().catch(() => '');
        this.logger.warn(`Memory extraction ${id}: ${describeRefusal(model.label, target.model, response.status, body)}`);
      } else {
        for await (const chunk of response.chunks) {
          for (const item of reader.push(chunk)) {
            if (item.type === 'error') {
              if (!failed) this.logger.warn(`Memory extraction ${id}: the model stopped with an error: ${item.message}`);
              failed = true;
            } else text += item.text;
          }
        }
      }
    } catch (error) {
      if (error instanceof ModelHttpError && !error.sent) called = false;
      failed = true;
      this.logger.warn(`Memory extraction ${id}: the call didn't go through (${error instanceof Error ? error.message : String(error)})`);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    const usage = reader.usage;
    const charged = chargeFor(model, { called, refused, usage, worstCents }, now);
    await this.ledger
      .settleAnswer(
        id,
        { status: failed || !text.trim() ? 'failed' : 'finished', ...charged, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 },
        'memory_extractions',
      )
      .catch((error: unknown) => this.logger.warn(`Memory extraction ${id} wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
    if (failed) counts.failed = 1;
    return failed ? '' : text;
  }

  /** The prompt: the instructions, then the person, the place, the memories and instructions in scope, and the slice. */
  private async prompt(slice: Slice, person: { userId: string; name: string }, visible: readonly SliceItem[], now: Date): Promise<Prompt> {
    const access = await this.shareRoots.accessOf(slice.workspaceId, person.userId);
    const [roles, myTeams] = await Promise.all([
      this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [slice.workspaceId, person.userId]) as Promise<Array<{ role: string }>>,
      this.db.query(
        `SELECT t."id", t."name" FROM "teams" t WHERE t."workspace_id" = $1 AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))
         ORDER BY t."is_general" DESC, lower(t."name")`,
        [slice.workspaceId, person.userId],
      ) as Promise<Array<{ id: string; name: string }>>,
    ]);
    const place = slice.place.kind === 'one' ? slice.place : null;
    // The person's own memories and Guide layer go into a call only for a window nobody else reads
    // (a chat of theirs alone). Elsewhere the model could say one of them again as a teamspace's
    // fact, by mistake or asked to by a message in the window, and the audience rule would let it
    // through, since everyone there reads the window (security review 2026-12-08).
    const theirsAlone = slice.said.kind === 'chat' && slice.said.readers.every((userId) => userId === person.userId);
    // The memories in scope: the person's own (theirsAlone), the workspace's, and the place's teamspace and project; current facts only, newest first.
    const facts = await this.index.facts({ workspaceId: slice.workspaceId, userId: person.userId, access }, { section: 'current', forAgents: true, hidden: false });
    const inScope = facts
      .filter(
        (fact) =>
          fact.scope === 'workspace' ||
          (theirsAlone && fact.scope === 'personal' && fact.user_id === person.userId) ||
          (place && fact.scope === 'team' && fact.team_id === place.team.teamId) ||
          (place?.project && fact.scope === 'project' && fact.project_id === place.project.projectId),
      )
      .sort((a, b) => b.since.localeCompare(a.since));
    const files = new Map<string, PromptMemoryFile>();
    const fileOf = (fact: (typeof inScope)[number]): PromptMemoryFile => {
      const key = `${fact.scope}:${fact.file_id}`;
      if (!files.has(key)) {
        files.set(key, {
          scope: fact.scope,
          team: fact.scope === 'team' || fact.scope === 'project' ? (place?.team.name ?? null) : null,
          project: fact.scope === 'project' ? (place?.project?.name ?? null) : null,
          facts: [],
        });
      }
      return files.get(key)!;
    };
    let chars = 0;
    let count = 0;
    for (const fact of inScope) {
      if (count >= MEMORY_FACTS || chars + fact.text.length > MEMORY_CHARS) break;
      fileOf(fact).facts.push({ id: fact.memory_id, since: fact.since, kind: fact.kind, text: fact.text });
      chars += fact.text.length;
      count++;
    }
    if (![...files.values()].some((file) => file.scope === 'personal')) files.set('personal', { scope: 'personal', facts: [] });
    // The instructions in scope, cut to 2,000 characters each, so a rule already written isn't saved again.
    const layers = await this.layers.for({ workspaceId: slice.workspaceId, userId: person.userId, teams: place ? [{ id: place.team.teamId, name: place.team.name }] : [] }).catch(() => null);
    const cut = (text: string) => (text.length > INSTRUCTION_CHARS ? `${text.slice(0, INSTRUCTION_CHARS)}…` : text);
    const instructions = [
      ...(layers?.workspace?.trim() ? [{ scope: 'workspace' as const, text: cut(layers.workspace) }] : []),
      ...(layers?.teams ?? []).filter((team) => team.content.trim()).map((team) => ({ scope: 'team' as const, team: team.name, text: cut(team.content) })),
      ...(theirsAlone && layers?.personal?.trim() ? [{ scope: 'personal' as const, text: cut(layers.personal) }] : []),
    ];
    const transcript: PromptMessage[] = visible.map((item) => ({ ref: item.ref, by: item.by, role: item.role, at: item.at.toISOString(), text: item.text }));
    const role = roles[0] ? primaryRole(roles[0].role) : 'member';
    const input = extractInput({
      today: now.toISOString().slice(0, 10),
      person: `${person.name} · ${role} · team folders: ${myTeams.map((team) => team.name).join(', ') || 'none'}`,
      where: slice.where,
      memories: [...files.values()],
      instructions,
      transcript,
    });
    return { system: extractSystem(), messages: [{ role: 'user', content: input }] };
  }

  /**
   * One candidate, after the shape checks (contracts/memory.md, "After the model"): held to where
   * the work was, then through the writer with what it was learned from (what the run had used up
   * to the last message it cites), within the window's caps.
   */
  private async consider(
    slice: Slice,
    person: { userId: string; name: string },
    visible: readonly SliceItem[],
    candidate: ExtractCandidate,
    caps: { personal: number; other: number },
    counts: Counts,
  ): Promise<void> {
    const bump = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
    // What it was learned from: the slice up to the last part the call showed the model (and any it
    // cites after that), whoever may read each part (what the run had used before counts, as a message
    // records it). The model's citations only link the fact to where it was said: they can be wrong,
    // or steered by the text it read, so they never narrow the audience (security review 2026-12-08).
    const shown = Math.max(-1, ...visible.map((item) => slice.items.indexOf(item)));
    const last = Math.max(shown, ...candidate.evidence.map((ref) => slice.items.findIndex((item) => item.ref === ref)));
    const used = slice.items.slice(0, last + 1);
    // A number from a data source's answer is never stored, even when a person repeats it after the answer.
    if (used.some((item) => item.dataLooks) && /\d/.test(candidate.text)) return void bump('dropped_data');
    const held = holdToPlace({ scope: candidate.scope, team: candidate.team }, slice.place);
    const evidence: Evidence = {
      said: slice.said,
      roots: [...new Set(used.flatMap((item) => item.roots))],
      chats: await Promise.all([...new Set(used.flatMap((item) => item.chats))].map((chatId) => this.audience.chatReaders(chatId))),
      personalOnly: used.some((item) => item.personal),
      restricted: used.some((item) => item.restricted),
    };
    const personal = held.scope === 'personal' || evidence.personalOnly || evidence.restricted;
    if (personal ? caps.personal <= 0 : caps.other <= 0) return void bump('dropped_cap');
    const cited = visible.find((item) => item.ref === candidate.evidence[0]);
    let result: SaveResult;
    try {
      result = await this.writer.save(
        { text: candidate.text, kind: candidate.kind, since: candidate.since, scope: held.scope, teamId: held.teamId, projectId: held.projectId, replaces: candidate.replaces, shareTo: held.shareTo },
        {
          workspaceId: slice.workspaceId,
          person,
          agent: OTTERFLO_AGENT,
          from: 'extraction',
          runId: cited?.runId ?? [...visible].reverse().find((item) => item.runId)?.runId ?? null,
          chatId: slice.chatId,
          taskId: slice.taskId,
          source: cited?.source ?? null,
          evidence,
          evidenceRefs: candidate.evidence,
        },
      );
    } catch (error) {
      this.logger.warn(`A memory candidate wasn't saved: ${error instanceof Error ? error.message : String(error)}`);
      return void bump('failed_write');
    }
    switch (result.status) {
      case 'saved':
        if (result.target.scope === 'personal') caps.personal--;
        else caps.other--;
        return void bump(result.target.scope === 'personal' ? 'saved_personal' : 'saved');
      case 'saved_for_person':
        caps.personal--;
        return void bump('kept_personal');
      case 'suggested':
        caps.other--;
        return void bump('suggested');
      case 'known':
        return void bump('known');
      case 'dropped':
        return void bump(`dropped_${result.reason}`);
    }
  }

  /** At most MEMORY_EXTRACTIONS_PER_PERSON_PER_DAY calls a person's work may make a day. */
  private async overDailyCap(userId: string, now: Date): Promise<boolean> {
    const rows: Array<{ n: number }> = await this.db.query(
      `SELECT count(*)::int AS "n" FROM "memory_extractions" WHERE "user_id" = $1 AND "created_at" > $2::timestamptz - interval '1 day'`,
      [userId, now],
    );
    return (rows[0]?.n ?? 0) >= this.perPersonPerDay;
  }
}
