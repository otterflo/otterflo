import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type ChangeEvent, parseChangeEvent, type Reader } from '../../files-home/lib/changes.js';
import type { HistoryChangeDto } from '../dto/history.dto.js';
import { joinLines, joins, kindOf, startedAt, versionsOf } from '../lib/join-lines.js';
import type { Lookups } from '../lib/lookups.js';
import { type Listed, nothing, type Source } from '../lib/page.js';
import { foldersOf, type HistoryWho, isAskedFor, tell, type Told, type TracedChange } from '../lib/told.js';

/** Lines of the log read at a time, and for one page. */
const LINES_AT_ONCE = 2_000;
const MAX_LINES = 5_000;
/** Changes looked into at a time, at most: as many as the page still wants, and some more for those that aren't told. Few enough for a slow storage service to answer. */
const CHANGES_AT_ONCE = 30;
const SPARE = 10;
/** How far back the start of a long change is looked for: this many lines of its file, then ten times as many, and so on. */
const LOOK_BACK = [100, 1_000, 10_000];
/** Lines read for that at a time, for all changes of a page together: something can save a hundred files every minute. */
const LOOK_BACK_AT_ONCE = 10_000;

export interface FilesQuestion {
  workspaceId: string;
  reader: Reader;
  /** The share roots asked about, every one of them the reader's to open. */
  roots: ReadonlySet<string>;
  /** Only what is directly in these folders. Null: everything. */
  folders: readonly string[] | null;
  who: HistoryWho;
  /** The log as this page's first one found it: its newest line. */
  head: number;
  /** Read the lines below this one. Null: none are left. */
  from: number | null;
  limit: number;
  now: Date;
}

export interface FoundChange {
  change: TracedChange;
  told: Told;
}

interface LineRow {
  seq: string;
  event: unknown;
}

interface AroundRow {
  last_seq: string | null;
  last_event: unknown;
  newer_seq: string | null;
  newer_event: unknown;
  before_seq: string | null;
  before_event: unknown;
}

const lineOf = (seq: string | null, event: unknown): ChangeEvent | null => (seq === null ? null : parseChangeEvent(event, Number(seq)));

/**
 * The changes to files and folders in History (contracts/product-api.md, "History"): lines of the
 * activity log, newest first, joined into changes (lib/join-lines.ts), each checked against what the
 * storage service gives the reader now (lib/told.ts).
 */
@Injectable()
export class FileChangesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The newest changes below `from` the reader may read of, as far back as one page looks. */
  async find(question: FilesQuestion, lookups: Lookups): Promise<Source<FoundChange, number>> {
    const { from, limit } = question;
    if (from === null || !question.roots.size) return nothing();
    const found: Array<Listed<FoundChange, number>> = [];
    let stopped = { at: question.now.getTime(), mark: from };
    for (let read = 0; read < MAX_LINES; ) {
      const count = Math.min(LINES_AT_ONCE, MAX_LINES - read);
      const rows = await this.lines(question, stopped.mark, count);
      const lines = rows.flatMap((row) => parseChangeEvent(row.event, Number(row.seq)) ?? []);
      // Joined before anything is left out: somebody else's save in between ends a change, whoever may read of it.
      const changes = joinLines(lines).filter((change) => isAskedFor(change, question));
      for (let next = 0; next < changes.length; ) {
        const batch = changes.slice(next, next + Math.min(CHANGES_AT_ONCE, limit - found.length + SPARE));
        next += batch.length;
        for (const each of await this.told(question, batch, lookups)) {
          found.push({ at: Date.parse(each.change.newest.at), mark: each.change.newest.seq, item: each });
        }
        const { at, seq } = batch.at(-1)!.newest;
        if ((found.length >= limit || lookups.spent) && next < changes.length) return { from, found, stopped: { at: Date.parse(at), mark: seq } };
      }
      if (rows.length < count) return { from, found, stopped: null };
      stopped = { at: lines.length ? Date.parse(lines.at(-1)!.at) : stopped.at, mark: Number(rows.at(-1)!.seq) };
      if (found.length >= limit || lookups.spent) break;
      read += rows.length;
    }
    return { from, found, stopped };
  }

  /** Those changes for the answer, each with where it began and what came before it. */
  async describe(workspaceId: string, found: readonly FoundChange[]): Promise<HistoryChangeDto[]> {
    await this.lookBack(workspaceId, found.map(({ change }) => change));
    return found.map(({ change, told }) => {
      const { newest, oldest } = change;
      return {
        id: String(newest.seq),
        firstId: String(oldest.seq),
        nodeId: newest.nodeId,
        rootId: told.rootId,
        parentId: told.parentId,
        nodeKind: newest.nodeKind,
        name: told.name,
        path: told.path,
        mediaType: newest.mediaType,
        kind: kindOf(change),
        ...versionsOf(change, change.before),
        before: told.before,
        gone: told.gone,
        by: { userId: newest.by.userId, name: newest.by.name, agent: newest.by.agent, runId: newest.by.runId, device: newest.by.device },
        startedAt: startedAt(change),
        at: newest.at,
      };
    });
  }

  private async lines({ workspaceId, folders }: FilesQuestion, below: number, count: number): Promise<LineRow[]> {
    if (!folders) return this.dataSource.query(`SELECT "seq", "event" FROM "activity" WHERE "workspace_id" = $1 AND "seq" < $2 ORDER BY "seq" DESC LIMIT $3`, [workspaceId, below, count]);
    return this.dataSource.query(
      `SELECT l."seq", l."event" FROM unnest($4::text[]) AS f("id") CROSS JOIN LATERAL (
         SELECT a."seq", a."event" FROM "activity" a
         WHERE a."workspace_id" = $1 AND a."event" ->> 'parentId' = f."id" AND a."seq" < $2
         ORDER BY a."seq" DESC LIMIT $3
       ) l ORDER BY l."seq" DESC LIMIT $3`,
      [workspaceId, below, count, folders],
    );
  }

  /** The ones of these changes the reader may read of, in their order. */
  private async told({ workspaceId, reader, head }: FilesQuestion, changes: ReadonlyArray<Pick<TracedChange, 'newest' | 'oldest'>>, lookups: Lookups): Promise<FoundChange[]> {
    const rows: AroundRow[] = await this.dataSource.query(
      `SELECT l."seq" AS "last_seq", l."event" AS "last_event", n."seq" AS "newer_seq", n."event" AS "newer_event", b."seq" AS "before_seq", b."event" AS "before_event"
       FROM unnest($2::text[], $3::bigint[], $4::bigint[]) WITH ORDINALITY AS c("node", "newest", "oldest", "place")
       LEFT JOIN LATERAL (
         SELECT a."seq", a."event" FROM "activity" a WHERE a."workspace_id" = $1 AND a."event" ->> 'nodeId' = c."node" ORDER BY a."seq" DESC LIMIT 1
       ) l ON true
       LEFT JOIN LATERAL (
         SELECT a."seq", a."event" FROM "activity" a WHERE a."workspace_id" = $1 AND a."event" ->> 'nodeId' = c."node" AND a."seq" > c."newest" AND a."seq" <= $5 ORDER BY a."seq" LIMIT 1
       ) n ON true
       LEFT JOIN LATERAL (
         SELECT a."seq", a."event" FROM "activity" a WHERE a."workspace_id" = $1 AND a."event" ->> 'nodeId' = c."node" AND a."seq" < c."oldest" ORDER BY a."seq" DESC LIMIT 1
       ) b ON true
       ORDER BY c."place"`,
      [workspaceId, changes.map((change) => change.newest.nodeId), changes.map((change) => change.newest.seq), changes.map((change) => change.oldest.seq), head],
    );
    const traced = changes.flatMap(({ newest, oldest }, index): TracedChange[] => {
      const row = rows[index]!;
      const newer = lineOf(row.newer_seq, row.newer_event);
      // The end of a change that an earlier page, or the lines read before these, had already.
      if (newer && joins(newer, newest)) return [];
      const last = lineOf(row.last_seq, row.last_event);
      return last ? [{ newest, oldest, last, before: lineOf(row.before_seq, row.before_event) }] : [];
    });
    await lookups.look(traced.flatMap(foldersOf));
    // Nothing is there for them in a folder that isn't: a deleted folder is one question, not one for each file it held.
    await lookups.look(traced.filter(({ last }) => !last.parentId || lookups.given.has(last.parentId)).map(({ newest }) => newest.nodeId));
    return traced.flatMap((change) => {
      const told = tell(change, reader, lookups.given);
      return told ? [{ change, told }] : [];
    });
  }

  /** Finds the first line of each change that goes on below the lines it was found in; the oldest one it read, when a change goes on below that too. */
  private async lookBack(workspaceId: string, changes: readonly TracedChange[]): Promise<void> {
    let open = changes.filter((change) => change.before && joins(change.oldest, change.before));
    for (const most of LOOK_BACK) {
      if (!open.length) return;
      const count = Math.min(most, Math.ceil(LOOK_BACK_AT_ONCE / open.length));
      const rows: Array<LineRow & { place: string }> = await this.dataSource.query(
        `SELECT c."place", l."seq", l."event" FROM unnest($2::text[], $3::bigint[]) WITH ORDINALITY AS c("node", "oldest", "place")
         CROSS JOIN LATERAL (
           SELECT a."seq", a."event" FROM "activity" a WHERE a."workspace_id" = $1 AND a."event" ->> 'nodeId' = c."node" AND a."seq" < c."oldest" ORDER BY a."seq" DESC LIMIT $4
         ) l ORDER BY c."place", l."seq" DESC`,
        [workspaceId, open.map((change) => change.newest.nodeId), open.map((change) => change.oldest.seq), count],
      );
      const older = open.map((): ChangeEvent[] => []);
      for (const row of rows) {
        const line = lineOf(row.seq, row.event);
        if (line) older[Number(row.place) - 1]!.push(line);
      }
      open = open.filter((change, index) => {
        for (const line of older[index]!) {
          change.before = line;
          if (!joins(change.oldest, line)) return false;
          change.oldest = line;
        }
        change.before = null;
        return older[index]!.length === count;
      });
    }
  }
}
