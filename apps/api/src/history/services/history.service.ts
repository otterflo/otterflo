import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import type { Reader } from '../../files-home/lib/changes.js';
import { baselineOf, readVisit } from '../../files-home/lib/visits.js';
import { VisibleFilesService } from '../../files-home/services/visible-files.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type HistoryDto, type HistoryQueryDto, PAGE, PRIVATE } from '../dto/history.dto.js';
import { type CursorQuestion, decodeCursor, encodeCursor, exactly, type HistoryCursor, markAt } from '../lib/cursor.js';
import { Lookups } from '../lib/lookups.js';
import { takePage } from '../lib/page.js';
import { openTo } from '../lib/told.js';
import { FileChangesService } from './file-changes.service.js';
import { HistoryRunsService } from './history-runs.service.js';
import { RepoTurnsService } from './repo-turns.service.js';
import { RoutineChangesService } from './routine-changes.service.js';

/** What is asked, with every folder in it one the reader can open now. */
interface Asked {
  reader: Reader;
  /** The share roots asked about. */
  roots: ReadonlySet<string>;
  folders: string[] | null;
}

/**
 * History (contracts/product-api.md, "History"): everything that changed in the folders a person can
 * open now, by people and by agents, newest first and page by page. Three sources keep it: the
 * activity log (files and folders), the turns that worked in repos, and routines' changes. Each says
 * for itself what the reader may know of, now, for every page.
 */
@Injectable()
export class HistoryService {
  private readonly sealer: Sealer;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly visible: VisibleFilesService,
    private readonly files: FileChangesService,
    private readonly repos: RepoTurnsService,
    private readonly routines: RoutineChangesService,
    private readonly runs: HistoryRunsService,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('history-cursor');
  }

  async page(actor: Actor, workspaceId: string, query: HistoryQueryDto): Promise<HistoryDto> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    const question: CursorQuestion = {
      workspaceId: workspace.id,
      userId: actor.userId,
      who: query.who ?? 'everyone',
      teamId: query.teamId?.toLowerCase() ?? null,
      folderIds: [...new Set(query.folderId?.map((id) => id.toLowerCase()))],
    };
    const from = query.before === undefined ? null : decodeCursor(query.before, this.sealer, question);
    if (query.before !== undefined && !from) throw invalid('`before` is not where a page of this history ended. Start again without it.');
    const lookups = new Lookups((ids, wait) => this.visible.visibleNodes(actor, workspace.id, ids, wait));
    try {
      const asked = await this.asked(actor, role, question, lookups);
      return await this.read(question, asked, query.limit ?? PAGE, from ?? (await this.start(question)), lookups);
    } catch (error) {
      // A name nobody could check is never told, and a change left out for that would be a wrong answer too.
      if (error instanceof StorageError) throw storageUnavailable();
      throw error;
    }
  }

  private async read(question: CursorQuestion, { reader, roots, folders }: Asked, limit: number, from: HistoryCursor, lookups: Lookups): Promise<HistoryDto> {
    const { workspaceId, userId, who, teamId } = question;
    const now = new Date();
    const [visit, files, turns, routines] = await Promise.all([
      readVisit((sql, params) => this.dataSource.query(sql, params), workspaceId, userId),
      this.files.find({ workspaceId, reader, roots, folders, who, head: from.head, from: from.files, limit, now }, lookups),
      this.repos.find({ workspaceId, reader, roots, from, limit }),
      this.routines.find({ workspaceId, readerId: userId, teamId, who, from: from.routines, limit }),
    ]);
    const page = takePage({ files, ...turns, routines }, limit);
    const worked = [...page.turns.items, ...page.pushed.items, ...page.unreported.items].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const routineChanges = page.routines.items;
    const runs = await this.runs.byId(workspaceId, userId, [
      ...page.files.items.map(({ change }) => change.newest.by.runId),
      ...worked.map((turn) => turn.runId),
      ...routineChanges.map((change) => change.runId),
    ]);
    const [changes, repoChanges] = await Promise.all([this.files.describe(workspaceId, page.files.items), this.repos.describe(userId, worked, runs)]);
    // A turn doesn't name its run to someone who can't read the conversation, so that run isn't told either.
    const named = new Set([...changes.map((change) => change.by.runId), ...repoChanges.map((change) => change.runId), ...routineChanges.map((change) => change.runId)]);
    const next: HistoryCursor = {
      head: from.head,
      files: page.files.next,
      turns: page.turns.next,
      pushed: page.pushed.next,
      unreported: page.unreported.next,
      routines: page.routines.next,
    };
    const { head: _head, ...marks } = next;
    return {
      since: baselineOf(visit, now)?.at.toISOString() ?? null,
      changes,
      runs: [...runs.values()].filter((run) => named.has(run.id)),
      repoChanges,
      routineChanges,
      nextCursor: Object.values(marks).some((mark) => mark !== null) ? encodeCursor(next, this.sealer, question) : null,
    };
  }

  /** The reader and the folders asked about: 404 for one they can't open, as for one that isn't there. */
  private async asked(actor: Actor, role: string, { workspaceId, teamId, folderIds }: CursorQuestion, lookups: Lookups): Promise<Asked> {
    const personRoots = await this.visible.personRoots(workspaceId);
    const reader = await this.visible.reader(actor, workspaceId, role, personRoots);
    let roots = reader.roots;
    if (teamId === PRIVATE) {
      if (actor.apiKey) throw notFound("An API key can't open a Private folder.");
      roots = new Set([...personRoots].filter(([rootId, userId]) => userId === actor.userId && reader.roots.has(rootId)).map(([rootId]) => rootId));
    } else if (teamId) {
      const rows: Array<{ root_id: string }> = await this.dataSource.query(`SELECT "root_id" FROM "teams" WHERE "id" = $1 AND "workspace_id" = $2`, [teamId, workspaceId]);
      const root = rows[0]?.root_id;
      if (!root || !reader.roots.has(root)) throw notFound('Team not found.');
      roots = new Set([root]);
    }
    if (!folderIds.length) return { reader, roots, folders: null };
    await lookups.look(folderIds);
    const folders = folderIds.filter((id) => openTo(reader, lookups.given, id)?.kind === 'folder');
    if (!folders.length) throw notFound('Folder not found.');
    return { reader, roots, folders };
  }

  /** Where the first page starts: at what there is now, in the lists that are asked for. */
  private async start({ workspaceId, who, teamId, folderIds }: CursorQuestion): Promise<HistoryCursor> {
    const [row]: Array<{ head: string; now: string }> = await this.dataSource.query(
      `SELECT COALESCE(max("seq"), 0) AS "head", ${exactly('now()')} AS "now" FROM "activity" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    // Some of the times are the database's and some this server's: from whichever clock is ahead.
    const here = markAt(new Date());
    const mark = row!.now > here.at ? { ...here, at: row!.now } : here;
    // Repos and routines are team folders', so neither is in Private, nor in some folders' own history.
    const routines = folderIds.length || teamId === PRIVATE ? null : mark;
    // Only agents work in repos.
    const turns = who === 'people' ? null : routines;
    return { head: Number(row!.head), files: Number(row!.head) + 1, turns, pushed: turns, unreported: turns, routines };
  }
}
