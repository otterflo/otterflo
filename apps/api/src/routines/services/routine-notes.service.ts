import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import { RunStorageService } from '../../runs/services/run-storage.service.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { User } from '../../users/entities/user.entity.js';
import { OWN_RUN_NOTE, routineNote } from '../lib/routine-notes.js';
import { RoutineFoldersService } from './routine-folders.service.js';
import { type LastWords, RoutineRunsService } from './routine-runs.service.js';
import { actorFor, RoutinesService } from './routines.service.js';

/** The most routines one run is told about. */
const TOLD_MAX = 3;
/** The most accounts, looks at data sources or chats one event counts (`plugin.used`, `recall.used`). */
const COUNTED_MAX = 50;

type Uses = LastWords['uses'];

/**
 * What a run's agent is told about a routine, after the person's words (contracts/routines.md, "What
 * the agent is told"; the words are lib/routine-notes.ts's). A run in a routine's chat, or whose
 * message is about one, hears only what its person sees of it, and in a chat others read only what
 * each of them could. What it hears counts as used by the run from there on, so what it says next is
 * hidden from whoever can't open that (contracts/chat-sharing.md, "Hidden parts").
 */
@Injectable()
export class RoutineNotesService implements OnModuleInit {
  private readonly logger = new Logger(RoutineNotesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly contextParts: RunContextParts,
    private readonly runStorage: RunStorageService,
    private readonly streams: RunStreamsService,
    private readonly routines: RoutinesService,
    private readonly folders: RoutineFoldersService,
    private readonly routineRuns: RoutineRunsService,
  ) {}

  onModuleInit(): void {
    this.contextParts.addNotes((run) => this.notesFor(run));
  }

  /** The lines for a run's instruction. Never fails the run: what can't be told, or counted, isn't. */
  async notesFor(run: Run): Promise<string[]> {
    // An agent that another one started hears what it needs from that one.
    if (run.parentRunId) return [];
    try {
      if (run.routineId) return (await this.writesOneResult(run.routineId)) ? [OWN_RUN_NOTE] : [];
      return run.kind === 'chat' && run.chatId ? await this.aboutRoutines(run, run.chatId) : [];
    } catch (error) {
      this.logger.warn(`Run ${run.id} wasn't told about its routine: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  /** One with lanes shows each lane's task, and nothing as what it wrote. */
  private async writesOneResult(routineId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM "routines" WHERE "id" = $1 AND "lanes" = '[]'::jsonb`, [routineId]);
    return rows.length > 0;
  }

  private async aboutRoutines(run: Run, chatId: string): Promise<string[]> {
    const rows: Array<{ id: string; own: boolean }> = await this.dataSource.query(
      // `about`: what a message is about (contracts/product-api.md), read from the row so that it is null where messages don't say.
      `SELECT r."id"::text AS "id", true AS "own" FROM "routines" r WHERE r."chat_id" = $1
       UNION ALL
       SELECT DISTINCT to_jsonb(m)->'about'->>'id', false FROM "chat_messages" m
        WHERE (m."id" = $2 OR m."started_run_id" = $3) AND m."chat_id" = $1 AND to_jsonb(m)->'about'->>'kind' = 'routine'`,
      [chatId, run.messageId, run.id],
    );
    const own = rows.find((row) => row.own)?.id ?? null;
    const ids = [...new Set(rows.map((row) => row.id))].slice(0, TOLD_MAX);
    if (!ids.length) return [];
    const [seen, teams, narrowing] = await Promise.all([
      this.routines.seen(run.workspaceId, run.startedBy, ids),
      this.folders.teams(run.workspaceId),
      this.runStorage.narrowingFor(run),
    ]);
    if (!narrowing) return [];
    // `roots`: in a chat others read, the folders every one of them opens.
    const { roots, shared } = narrowing;
    const told = ids.flatMap((id) => {
      const routine = seen.get(id);
      const rootId = routine && teams.get(routine.teamId)?.rootId;
      return routine && rootId && (!roots || roots.includes(rootId)) ? [{ routine, rootId }] : [];
    });
    if (!told.length) return [];
    // Its last result is in its own chat; elsewhere, only its person hears it, in a chat of their own.
    const reader = shared || told.every(({ routine }) => routine.id === own) ? null : await this.readerFor(run);
    const lasts = await Promise.all(told.map(({ routine }) => (reader && routine.id !== own ? this.routineRuns.lastWords(reader, routine) : null)));
    const notes = await Promise.all(
      told.map(async ({ routine }, at) => {
        const last = lasts[at];
        return routineNote({
          id: routine.id,
          name: routine.name,
          state: routine.state,
          triggers: routine.triggers,
          action: routine.action,
          instruction: routine.instruction,
          ownedBy: routine.ownerId === run.startedBy ? null : await this.routines.ownerName(routine),
          place: routine.id === own ? { own: true } : { own: false, last: last ? { text: last.text, at: last.at } : null },
        });
      }),
    );
    await this.count(run, chatId, [...told.map(({ rootId }) => ({ roots: [rootId], sources: [], accounts: [], chats: [] })), ...lasts.flatMap((last) => last?.uses ?? [])]);
    return notes;
  }

  private async readerFor(run: Run) {
    const [user, reach] = await Promise.all([this.users.findOneBy({ id: run.startedBy }), this.folders.reach(run.workspaceId, run.startedBy)]);
    return user && reach.role ? { actor: actorFor(user, run.workspaceId), workspaceId: run.workspaceId, role: reach.role } : null;
  }

  /** Counts these as used by the run, on its events: once each. Throws when they can't all be counted. */
  private async count(run: Run, chatId: string, uses: readonly Uses[]): Promise<void> {
    const rows: Uses[] = await this.dataSource.query(
      `SELECT "roots", "sources", "plugins" AS "accounts", "chats" FROM "run_roots" WHERE "run_id" = $1 AND "seq" > 0`,
      [run.id],
    );
    const fresh = (key: keyof Uses) => {
      const known = new Set(rows.flatMap((row) => row[key]));
      return [...new Set(uses.flatMap((use) => use[key]))].filter((id) => !known.has(id));
    };
    const [roots, sources, accounts, chats] = [fresh('roots'), fresh('sources'), fresh('accounts'), fresh('chats').filter((id) => id !== chatId)];
    if ([sources, accounts, chats].some((ids) => ids.length > COUNTED_MAX)) throw new Error('its last result drew on more than can be counted');
    if (accounts.length) await this.streams.appendEvent(run.id, 'plugin.used', { accounts });
    if (roots.length || sources.length || chats.length) await this.streams.appendEvent(run.id, 'recall.used', { roots, sources, chats });
  }
}
