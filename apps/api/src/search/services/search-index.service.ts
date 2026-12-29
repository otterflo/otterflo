import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { basename, isTaskPath } from '../../tasks/lib/task-paths.js';
import type { DocumentKind, GrepState } from '../entities/search-document.entity.js';
import { GREP_CHECK, type GrepColumns, partWindows } from '../lib/grep-text.js';
import { addApplied, floorAt, rangesOf, type Watermark } from '../lib/grep-watermark.js';
import { cleanText, folderOf, splitParts, wordsOf } from '../lib/text.js';

/** One thing to index, before its text is cleaned and cut into parts. */
export interface DocumentInput {
  workspaceId: string;
  kind: DocumentKind;
  /** The node id (files, tasks), or the chat, message or comment id. */
  sourceId: string;
  nodeId?: string | null;
  rootId?: string | null;
  chatId?: string | null;
  messageId?: string | null;
  commentId?: string | null;
  taskId?: string | null;
  title: string;
  path?: string | null;
  body: string;
  /** The file version (files, tasks): a row never goes back to an older one. */
  version?: number | null;
  eventSeq?: number | null;
  updatedAt: Date | string;
  /** Files and tasks: how the text stands for grep (lib/grep-text.ts). Absent: `check`. */
  grep?: GrepColumns | null;
}

/** A name, title or path is at most this many characters in the index. */
const MAX_TITLE_CHARS = 2_000;
const NODE_KINDS = ['file', 'task'] as const;
/** Messages and comments written in one backfill statement batch. */
const BATCH = 200;

/** The tsvector of a part: title (A), folder (B), text (D). Parameters: title words, folder words, text words. */
const TSV = (title: string, folder: string, text: string) =>
  `setweight(to_tsvector('simple', ${title}), 'A') || setweight(to_tsvector('simple', ${folder}), 'B') || setweight(to_tsvector('simple', ${text}), 'D')`;

/** Writes of one thing take turns, across API instances: a file's file and task rows share one lock. */
const lockKey = (kind: DocumentKind, sourceId: string) =>
  kind === 'file' || kind === 'task' ? `search:node:${sourceId}` : `search:${kind}:${sourceId}`;

const lock = (tx: EntityManager, key: string) => tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [key]);

/** The workspace, chat, message or comment went while it was being indexed. */
export const isGoneRow = (error: unknown) => (error as { driverError?: { code?: string } } | null)?.driverError?.code === '23503';

/**
 * Writes the search index (contracts/search.md, "Index"): every part of a file, task file,
 * comment, chat title or message, replaced at once. Chats and tasks call the small hooks below
 * as they write (one call each); they never wait for the index, and a hook that fails is logged
 * and left to the next backfill.
 */
@Injectable()
export class SearchIndexService {
  private readonly logger = new Logger(SearchIndexService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // --- hooks ---------------------------------------------------------------------------------

  /** A chat was created or renamed. */
  chatChanged(chatId: string): void {
    this.later(`chat ${chatId}`, () => this.indexChat(chatId));
  }

  /**
   * A chat was deleted (contracts/product-api.md, "Pin, archive and delete"): its title and every
   * message go from the index. Nothing writes them again: the writers skip deleted chats.
   */
  chatDeleted(chatId: string): void {
    this.later(`deleted chat ${chatId}`, () => this.removeChat(chatId));
  }

  /** A person posted a message. Agents' messages are indexed when their run ends. */
  messagePosted(messageId: string): void {
    this.later(`message ${messageId}`, () => this.indexMessages({ ids: [messageId] }));
  }

  /** A comment was added to a task. */
  commentAdded(commentId: string): void {
    this.later(`comment ${commentId}`, () => this.indexComments({ ids: [commentId] }));
  }

  private later(what: string, work: () => Promise<unknown>): void {
    void work().catch((error: unknown) => {
      this.logger.warn(`Search: ${what} was not indexed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  // --- writes --------------------------------------------------------------------------------

  /**
   * Replaces every part of one thing. A file's row of the other node kind goes (a task file that
   * became a plain file, or back); its own kind's rows are overwritten, never removed first.
   * False, and nothing written, when a newer version of the file is already indexed.
   */
  async write(doc: DocumentInput): Promise<boolean> {
    return this.dataSource.transaction(async (tx) => {
      await lock(tx, lockKey(doc.kind, doc.sourceId));
      return this.writeIn(tx, doc);
    });
  }

  private async writeIn(tx: EntityManager, doc: DocumentInput): Promise<boolean> {
    if (doc.version !== undefined && doc.version !== null) {
      const rows: Array<{ version: number | null }> = await tx.query(
        `SELECT max(version) AS version FROM search_documents WHERE kind = $1 AND source_id = $2`,
        [doc.kind, doc.sourceId],
      );
      const known = rows[0]?.version ?? null;
      if (known !== null && known > doc.version) return false;
    }
    if ((doc.kind === 'file' || doc.kind === 'task') && doc.nodeId) {
      await tx.query(`DELETE FROM search_documents WHERE node_id = $1 AND kind = $2`, [doc.nodeId, doc.kind === 'file' ? 'task' : 'file']);
    }
    const title = cleanText(doc.title, MAX_TITLE_CHARS);
    const path = doc.path ? cleanText(doc.path, MAX_TITLE_CHARS) : null;
    const parts = splitParts(cleanText(doc.body));
    const taskId = doc.taskId ? cleanText(doc.taskId, 50) : null;
    const isNode = doc.kind === 'file' || doc.kind === 'task';
    const grep = isNode ? (doc.grep ?? GREP_CHECK) : null;
    const windows = grep ? partWindows(parts, grep) : parts.map(() => ({ before: '', after: '' }));
    await tx.query(
      `INSERT INTO search_documents (workspace_id, kind, source_id, part, node_id, root_id, chat_id, message_id, comment_id, task_id,
         title, path, body, tsv, version, event_seq, updated_at, indexed_at, grep_state, grep_before, grep_after)
       SELECT $1::uuid, $2::text, $3::text, (p.n - 1)::int, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9::text,
         $10::text, $11::text, p.body, ${TSV('$12::text', '$13::text', 'p.words')}, $14::int, $15::bigint, $16::timestamptz, now(),
         $19::text, p.before, p.after
       FROM unnest($17::text[], $18::text[], $20::text[], $21::text[]) WITH ORDINALITY AS p(body, words, before, after, n)
       ON CONFLICT (kind, source_id, part) DO UPDATE SET
         workspace_id = EXCLUDED.workspace_id, node_id = EXCLUDED.node_id, root_id = EXCLUDED.root_id,
         chat_id = EXCLUDED.chat_id, message_id = EXCLUDED.message_id, comment_id = EXCLUDED.comment_id,
         task_id = EXCLUDED.task_id, title = EXCLUDED.title, path = EXCLUDED.path, body = EXCLUDED.body, tsv = EXCLUDED.tsv,
         version = EXCLUDED.version, event_seq = GREATEST(search_documents.event_seq, EXCLUDED.event_seq),
         updated_at = EXCLUDED.updated_at, indexed_at = now(),
         grep_state = EXCLUDED.grep_state, grep_before = EXCLUDED.grep_before, grep_after = EXCLUDED.grep_after`,
      [
        doc.workspaceId,
        doc.kind,
        doc.sourceId,
        doc.nodeId ?? null,
        doc.rootId ?? null,
        doc.chatId ?? null,
        doc.messageId ?? null,
        doc.commentId ?? null,
        taskId,
        title,
        path,
        wordsOf(taskId ? `${taskId} ${title}` : title),
        path ? wordsOf(folderOf(path)) : '',
        doc.version ?? null,
        doc.eventSeq ?? null,
        doc.updatedAt,
        parts,
        parts.map(wordsOf),
        grep?.state ?? null,
        windows.map((window) => window.before),
        windows.map((window) => window.after),
      ],
    );
    await tx.query(`DELETE FROM search_documents WHERE kind = $1 AND source_id = $2 AND part >= $3`, [doc.kind, doc.sourceId, parts.length]);
    return true;
  }

  /** The database's clock, as the rows' `indexed_at`: as text, since a Date would lose its microseconds. */
  async now(): Promise<string> {
    const [{ now }] = (await this.dataSource.query(`SELECT now()::text AS now`)) as [{ now: string }];
    return now;
  }

  /** A change event found a file's rows right: they count as written now. False when it has none (they went meanwhile). */
  async seen(nodeId: string, eventSeq: number | null): Promise<boolean> {
    const updated: [unknown[], number] = await this.dataSource.query(
      `UPDATE search_documents SET indexed_at = now(), event_seq = GREATEST(event_seq, $3::bigint) WHERE node_id = $1 AND kind = ANY($2::text[])`,
      [nodeId, NODE_KINDS, eventSeq],
    );
    return Number(updated[1] ?? 0) > 0;
  }

  /**
   * A file's new name, path or folder, when its content didn't change (a rename or a move): every
   * part's title, path and words are rewritten from the text already stored. False when it has no
   * rows (they went meanwhile).
   */
  async repath(change: { nodeId: string; rootId: string; path: string; title: string; eventSeq?: number | null }): Promise<boolean> {
    return this.dataSource.transaction(async (tx) => {
      await lock(tx, lockKey('file', change.nodeId));
      const rows: Array<{ id: string; body: string; task_id: string | null }> = await tx.query(
        `SELECT id, body, task_id FROM search_documents WHERE node_id = $1 AND kind = 'file'`,
        [change.nodeId],
      );
      if (!rows.length) return false;
      const title = cleanText(change.title, MAX_TITLE_CHARS);
      const path = cleanText(change.path, MAX_TITLE_CHARS);
      await tx.query(
        `UPDATE search_documents d SET title = $2::text, path = $3::text, root_id = $4::uuid, tsv = ${TSV('$5::text', '$6::text', 'v.words')},
           event_seq = GREATEST(d.event_seq, $7::bigint), indexed_at = now()
         FROM unnest($1::uuid[], $8::text[]) AS v(id, words) WHERE d.id = v.id`,
        [
          rows.map((row) => row.id),
          title,
          path,
          change.rootId,
          wordsOf(title),
          wordsOf(folderOf(path)),
          change.eventSeq ?? null,
          rows.map((row) => wordsOf(row.body)),
        ],
      );
      return true;
    });
  }

  /** Forgets files (their file and task rows). */
  async removeNodes(nodeIds: string[]): Promise<void> {
    const ids = nodeIds.filter(isUuid);
    if (!ids.length) return;
    await this.dataSource.query(`DELETE FROM search_documents WHERE node_id = ANY($1::uuid[]) AND kind = ANY($2::text[])`, [ids, NODE_KINDS]);
  }

  /**
   * Forgets the files under a deleted folder, by path. Rows a later change event wrote stay, and
   * so do the rows of `keep`: files that are live there now.
   */
  async removeUnder(workspaceId: string, rootId: string, folderPath: string, seq: number | null, keep: string[]): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM search_documents
       WHERE workspace_id = $1 AND root_id = $2 AND kind = ANY($6::text[]) AND starts_with(lower(path), $3 || '/')
         AND ($4::bigint IS NULL OR event_seq IS NULL OR event_seq < $4::bigint) AND NOT (node_id = ANY($5::uuid[]))`,
      [workspaceId, rootId, folderPath.toLowerCase(), seq, keep, NODE_KINDS],
    );
  }

  /**
   * Forgets a team folder's files that aren't in `live`: what was in it at `since` or later. Rows a
   * later change event wrote stay, and so do rows written since (the file may have come back).
   */
  async removeLeft(workspaceId: string, rootId: string, live: string[], seq: number | null, since: string): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM search_documents
       WHERE workspace_id = $1 AND root_id = $2 AND kind = ANY($5::text[]) AND NOT (node_id = ANY($3::uuid[]))
         AND ($4::bigint IS NULL OR event_seq IS NULL OR event_seq < $4::bigint) AND indexed_at < $6`,
      [workspaceId, rootId, live, seq, NODE_KINDS, since],
    );
  }

  /**
   * Forgets the file rows of a workspace that aren't in `live`, except rows written at or after
   * `since` (by a change event while a backfill read the tree). Returns how many went.
   */
  async removeFilesNotIn(workspaceId: string, live: string[], since: Date): Promise<number> {
    const result: [unknown[], number] = await this.dataSource.query(
      `DELETE FROM search_documents
       WHERE workspace_id = $1 AND kind = ANY($4::text[]) AND NOT (node_id = ANY($2::uuid[])) AND indexed_at < $3`,
      [workspaceId, live, since, NODE_KINDS],
    );
    return Number(result[1] ?? 0);
  }

  /**
   * What is indexed of a file: its node kind, version, path, folder, grep state (null: indexed before
   * grep's columns) and the last change event it took (null: none yet).
   */
  async known(nodeId: string): Promise<{
    kind: 'file' | 'task';
    version: number | null;
    path: string | null;
    rootId: string | null;
    grepState: GrepState | null;
    eventSeq: number | null;
  } | null> {
    const rows: Array<{
      kind: 'file' | 'task';
      version: number | null;
      path: string | null;
      root_id: string | null;
      grep_state: GrepState | null;
      event_seq: string | null;
    }> = await this.dataSource.query(
      `SELECT kind, version, path, root_id, grep_state, event_seq FROM search_documents WHERE node_id = $1 AND kind = ANY($2::text[]) ORDER BY part LIMIT 1`,
      [nodeId, NODE_KINDS],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      kind: row.kind,
      version: row.version,
      path: row.path,
      rootId: row.root_id,
      grepState: row.grep_state,
      eventSeq: row.event_seq === null ? null : Number(row.event_seq),
    };
  }

  // --- grep (contracts/search.md, "grep_files and the index") -------------------------------

  /**
   * A file the index couldn't read (or whose event was given up on): grep must read it. Its rows
   * say `check`; one with no rows gets a row by its name, of no version, so the next read
   * replaces it.
   */
  async markCheck(file: { workspaceId: string; nodeId: string; rootId: string; path: string; updatedAt?: Date | string }): Promise<void> {
    if (!isUuid(file.nodeId) || !isUuid(file.rootId)) return;
    const updated: [unknown[], number] = await this.dataSource.query(
      `UPDATE search_documents SET grep_state = 'check' WHERE node_id = $1 AND kind = ANY($2::text[])`,
      [file.nodeId, NODE_KINDS],
    );
    if (Number(updated[1] ?? 0) > 0) return;
    await this.writeGone(() =>
      this.write({
        workspaceId: file.workspaceId,
        kind: isTaskPath(file.path) ? 'task' : 'file',
        sourceId: file.nodeId,
        nodeId: file.nodeId,
        rootId: file.rootId,
        title: basename(file.path),
        path: file.path,
        body: '',
        version: null,
        updatedAt: file.updatedAt ?? new Date(),
        grep: GREP_CHECK,
      }),
    );
  }

  /** These change events of the workspace are applied: its grep watermark moves up past them. */
  async markApplied(workspaceId: string, seqs: number[]): Promise<void> {
    if (!isUuid(workspaceId) || !seqs.length) return;
    await this.updateWatermark(workspaceId, (mark) => addApplied(mark, seqs));
  }

  /** A backfill read the tree at `cursor`: at its start (when there is no mark yet) or once it indexed every file. */
  async grepFloor(workspaceId: string, cursor: number, when: 'start' | 'finish'): Promise<void> {
    if (!isUuid(workspaceId)) return;
    await this.updateWatermark(workspaceId, (mark) => floorAt(mark, cursor, when));
  }

  private async updateWatermark(workspaceId: string, change: (mark: Watermark) => Watermark): Promise<void> {
    try {
      await this.dataSource.transaction(async (tx) => {
        await tx.query(`INSERT INTO search_state (workspace_id) VALUES ($1) ON CONFLICT (workspace_id) DO NOTHING`, [workspaceId]);
        const rows: Array<{ grep_seq: string | null; grep_done: unknown }> = await tx.query(
          `SELECT grep_seq, grep_done FROM search_state WHERE workspace_id = $1 FOR UPDATE`,
          [workspaceId],
        );
        const row = rows[0];
        if (!row) return;
        const before: Watermark = { seq: row.grep_seq === null ? null : Number(row.grep_seq), done: rangesOf(row.grep_done) };
        const after = change(before);
        if (after.seq === before.seq && JSON.stringify(after.done) === JSON.stringify(before.done)) return;
        await tx.query(`UPDATE search_state SET grep_seq = $2, grep_done = $3::jsonb WHERE workspace_id = $1`, [
          workspaceId,
          after.seq,
          JSON.stringify(after.done),
        ]);
      });
    } catch (error) {
      // The workspace is gone: nothing to keep.
      if (!isGoneRow(error)) throw error;
    }
  }

  // --- chats and comments, read from their tables -------------------------------------------

  /** A deleted chat's title and messages, out of the index. */
  async removeChat(chatId: string): Promise<void> {
    if (!isUuid(chatId)) return;
    await this.dataSource.transaction(async (tx) => {
      await lock(tx, lockKey('chat', chatId));
      await tx.query(`DELETE FROM search_documents WHERE chat_id = $1 AND kind IN ('chat', 'message')`, [chatId]);
    });
  }

  /** A chat's title, as the chat is now: written, or removed when it has none or was deleted. */
  async indexChat(chatId: string): Promise<void> {
    if (!isUuid(chatId)) return;
    await this.dataSource.transaction(async (tx) => {
      await lock(tx, lockKey('chat', chatId));
      const rows: Array<{ workspace_id: string; title: string | null; updated_at: Date }> = await tx.query(
        `SELECT workspace_id, title, updated_at FROM chats WHERE id = $1 AND deleted_at IS NULL`,
        [chatId],
      );
      const chat = rows[0];
      if (!chat || !chat.title?.trim()) {
        await tx.query(`DELETE FROM search_documents WHERE kind = 'chat' AND source_id = $1`, [chatId]);
        return;
      }
      await this.writeIn(tx, {
        workspaceId: chat.workspace_id,
        kind: 'chat',
        sourceId: chatId,
        chatId,
        title: chat.title,
        body: '',
        updatedAt: chat.updated_at,
      });
    });
  }

  /**
   * People's and agents' messages (`role` user or assistant), by id, by run, or a workspace's in
   * pages after `after` (a backfill). `missingOnly` skips messages already indexed: they never
   * change. Returns how many were read and the last id, for paging.
   */
  async indexMessages(where: { ids?: string[]; runId?: string; workspaceId?: string; after?: string | null; missingOnly?: boolean }): Promise<{ read: number; last: string | null }> {
    const params: unknown[] = [];
    const add = (value: unknown) => `$${params.push(value)}`;
    // A deleted chat's messages are never written (contracts/product-api.md, "Pin, archive and delete").
    // Nor a message its sender took back before the agent had it (contracts/agent-runs.md, "Messages while a run works").
    const filters = [`m.role IN ('user', 'assistant')`, 'c.deleted_at IS NULL', `m.delivery_state IS DISTINCT FROM 'removed'`];
    if (where.ids) filters.push(`m.id = ANY(${add(where.ids.filter(isUuid))}::uuid[])`);
    if (where.runId) filters.push(`m.run_id = ${add(where.runId)}::uuid`);
    if (where.workspaceId) filters.push(`c.workspace_id = ${add(where.workspaceId)}::uuid`);
    if (where.after) filters.push(`m.id > ${add(where.after)}::uuid`);
    if (where.missingOnly) filters.push(`NOT EXISTS (SELECT 1 FROM search_documents d WHERE d.kind = 'message' AND d.source_id = m.id::text)`);
    const rows: Array<{ id: string; chat_id: string; workspace_id: string; content: string; created_at: Date }> = await this.dataSource.query(
      `SELECT m.id, m.chat_id, c.workspace_id, m.content, m.created_at
       FROM chat_messages m JOIN chats c ON c.id = m.chat_id
       WHERE ${filters.join(' AND ')} ORDER BY m.id LIMIT ${BATCH}`,
      params,
    );
    for (const row of rows) {
      await this.writeGone(() =>
        this.write({
          workspaceId: row.workspace_id,
          kind: 'message',
          sourceId: row.id,
          chatId: row.chat_id,
          messageId: row.id,
          title: '',
          body: row.content,
          updatedAt: row.created_at,
        }),
      );
    }
    return { read: rows.length, last: rows.at(-1)?.id ?? null };
  }

  /** Task comments, by id or a workspace's in pages, as indexMessages. */
  async indexComments(where: { ids?: string[]; workspaceId?: string; after?: string | null; missingOnly?: boolean }): Promise<{ read: number; last: string | null }> {
    const params: unknown[] = [];
    const add = (value: unknown) => `$${params.push(value)}`;
    const filters = ['true'];
    if (where.ids) filters.push(`t.id = ANY(${add(where.ids.filter(isUuid))}::uuid[])`);
    if (where.workspaceId) filters.push(`t.workspace_id = ${add(where.workspaceId)}::uuid`);
    if (where.after) filters.push(`t.id > ${add(where.after)}::uuid`);
    if (where.missingOnly) filters.push(`NOT EXISTS (SELECT 1 FROM search_documents d WHERE d.kind = 'comment' AND d.source_id = t.id::text)`);
    const rows: Array<{ id: string; workspace_id: string; task_id: string; content: string; created_at: Date }> = await this.dataSource.query(
      `SELECT t.id, t.workspace_id, t.task_id, t.content, t.created_at FROM task_comments t
       WHERE ${filters.join(' AND ')} ORDER BY t.id LIMIT ${BATCH}`,
      params,
    );
    for (const row of rows) {
      await this.writeGone(() =>
        this.write({
          workspaceId: row.workspace_id,
          kind: 'comment',
          sourceId: row.id,
          commentId: row.id,
          taskId: row.task_id,
          title: '',
          body: row.content,
          updatedAt: row.created_at,
        }),
      );
    }
    return { read: rows.length, last: rows.at(-1)?.id ?? null };
  }

  /**
   * Task runs' summaries (contracts/memory.md, "recall"): one row each, kind `run`, found as its
   * task by who can see the task. By id or a workspace's in pages, as indexMessages. A run with no
   * summary yet has nothing to find.
   */
  async indexRuns(where: { ids?: string[]; workspaceId?: string; after?: string | null; missingOnly?: boolean }): Promise<{ read: number; last: string | null }> {
    const params: unknown[] = [];
    const add = (value: unknown) => `$${params.push(value)}`;
    const filters = [`r.kind = 'task'`, `r.task_id IS NOT NULL`, `r.finished_at IS NOT NULL`];
    if (where.ids) filters.push(`r.id = ANY(${add(where.ids.filter(isUuid))}::uuid[])`);
    if (where.workspaceId) filters.push(`r.workspace_id = ${add(where.workspaceId)}::uuid`);
    if (where.after) filters.push(`r.id > ${add(where.after)}::uuid`);
    if (where.missingOnly) filters.push(`NOT EXISTS (SELECT 1 FROM search_documents d WHERE d.kind = 'run' AND d.source_id = r.id::text)`);
    const rows: Array<{ id: string; workspace_id: string; task_id: string; summary: string | null; agent: { name?: string } | null; finished_at: Date }> = await this.dataSource.query(
      `SELECT r.id, r.workspace_id, r.task_id, r.summary, r.agent, r.finished_at FROM runs r
       WHERE ${filters.join(' AND ')} ORDER BY r.id LIMIT ${BATCH}`,
      params,
    );
    for (const row of rows) {
      if (!row.summary?.trim()) continue;
      await this.writeGone(() =>
        this.write({
          workspaceId: row.workspace_id,
          kind: 'run',
          sourceId: row.id,
          taskId: row.task_id,
          title: runTitle(row.agent?.name ?? null, row.task_id),
          body: row.summary!,
          updatedAt: row.finished_at,
        }),
      );
    }
    return { read: rows.length, last: rows.at(-1)?.id ?? null };
  }

  /** A write whose chat, message, comment or workspace went meanwhile: nothing to index. */
  private async writeGone(write: () => Promise<unknown>): Promise<void> {
    try {
      await write();
    } catch (error) {
      if (!isGoneRow(error)) throw error;
    }
  }
}

/** A task run's title in search and recall: "Claude Code's run on FERN-2". */
export function runTitle(agentName: string | null, taskId: string): string {
  return `${agentName?.trim() || 'An agent'}'s run on ${taskId}`;
}
