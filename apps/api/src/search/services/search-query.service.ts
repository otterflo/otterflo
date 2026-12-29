import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { isOwnSql, unplacedNewsSql } from '../../sharing/lib/hidden-parts.js';
import { ACCOUNT_USE_ROWS } from '../../sharing/lib/plugin-uses.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import type { DocumentKind } from '../entities/search-document.entity.js';
import { decodeCursor, encodeCursor, type SearchCursor } from '../lib/cursor.js';
import { hitPattern, type ParsedQuery } from '../lib/query.js';
import { type ReaderScope, type ResultKind, resultKindOf } from '../lib/scope.js';
import { formatOf, readableText } from '../lib/readable.js';
import { hasHit, plainSnippet, type SnippetPart, snippetOf } from '../lib/snippet.js';

export const MAX_RESULTS = 50;
export const DEFAULT_RESULTS = 20;

/** Where the best hit of a result is. */
export type MatchedIn = 'name' | 'path' | 'content' | 'title' | 'description' | 'comment' | 'message' | 'run';

export interface SearchHit {
  kind: ResultKind;
  title: string | null;
  path: string | null;
  nodeId: string | null;
  taskId: string | null;
  chatId: string | null;
  messageId: string | null;
  commentId: string | null;
  teamId: string | null;
  /** The team's name, for agents. */
  teamName: string | null;
  status: string | null;
  matchedIn: MatchedIn;
  snippet: SnippetPart[];
  updatedAt: string;
}

export interface SearchPage {
  results: SearchHit[];
  nextCursor: string | null;
}

/** A result with the readable text of the part it was found in, and the share root it is in (files and tasks). */
export interface ResultText {
  hit: SearchHit;
  text: string;
  rootId: string | null;
  /** A task run's summary: the run (contracts/memory.md, "recall"). */
  runId?: string | null;
}

/** The best visible row of a result, as the query returns it. */
interface BestRow {
  key: string;
  rank_text: string;
  updated_at_text: string;
  updated_at: Date;
  kind: DocumentKind;
  node_id: string | null;
  root_id: string | null;
  chat_id: string | null;
  message_id: string | null;
  comment_id: string | null;
  task_id: string | null;
  source_id: string;
  title: string;
  path: string | null;
  body: string;
}

/**
 * In the query below: every folder a message drew on is one the reader opens now. Opening every
 * team folder (owners and admins) never opens a private root (someone's Private, an item shared
 * with someone, another chat's files), as in the chat itself (sharing/lib/hidden-parts.ts); their
 * own Private and this chat's files they do, and every private root behind an answer of their own.
 * That last not for an agent's search in its chat: what it says of a result others there may read.
 * With no folders on record: owners and admins, and its own person.
 */
const OPENS_ITS_FOLDERS = `(
               (cm.source_roots IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM unnest(cm.source_roots) AS sr("root")
                 -- IS NOT TRUE: a root the check can't settle (a null) counts as one they don't open.
                 WHERE (
                   ($4::boolean AND sr."root"::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-8')
                   OR ($7::uuid IS NULL AND ${isOwnSql('cm', '$8::uuid')} AND sr."root"::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-8')
                   OR sr."root" = ANY($5::uuid[])
                   OR (c.files_root_id IS NOT NULL AND sr."root" = c.files_root_id)
                   OR EXISTS (SELECT 1 FROM person_roots pr WHERE pr.workspace_id = $1::uuid AND pr.user_id = $8::uuid AND pr.root_id = sr."root")
                 ) IS NOT TRUE
               ))
               OR (cm.source_roots IS NULL AND ($4::boolean OR cm.author_user_id = $8::uuid))
             )`;

/**
 * The search itself (contracts/search.md). Permissions are applied in the query, row by row,
 * before anything is grouped, ranked or counted, so what a reader can't open never shapes what
 * they get:
 * - files and task files: their share root is one the reader can open;
 * - comments and task runs' summaries: the team folder their task's ID is bound to (`task_ids`),
 *   and only while a task file there holds that ID; the result is that task file;
 * - chat titles and messages: chats the reader created or that are shared with them. A message
 *   counts only when the reader would see it: a person's message, GitHub's news about a repo in a
 *   folder the reader can open, or an agent's message whose
 *   run used only folders the reader can open (one from before sharing, with no folders on
 *   record: owners and admins, and its own person), and whose looks at data sources were all as
 *   an audience the reader may see as (contracts/chat-sharing.md; one from before those were
 *   recorded: its own person). Other roles never match.
 * Each result is its best visible row; the snippet comes from that row alone.
 */
@Injectable()
export class SearchQueryService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
  ) {}

  async search(workspaceId: string, scope: ReaderScope, query: ParsedQuery, options: { limit?: number; cursor?: SearchCursor | null } = {}): Promise<SearchPage> {
    const limit = Math.min(Math.max(options.limit ?? DEFAULT_RESULTS, 1), MAX_RESULTS);
    if (!scope.documentKinds.length || !isUuid(workspaceId)) return { results: [], nextCursor: null };
    const rows = await this.bestRows(workspaceId, scope, query, limit + 1, options.cursor ?? null);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      results: (await this.describe(workspaceId, page, hitPattern(query))).map(({ hit }) => hit),
      nextCursor: rows.length > limit && last ? encodeCursor({ rank: last.rank_text, updatedAt: last.updated_at_text, key: last.key }) : null,
    };
  }

  /**
   * The best `limit` results with the readable text of the part each was found in (the
   * description, comment or message for tasks and chats), and the share root it is in: what an
   * answer reads (contracts/search.md, "Answers"). The same rows, in the same order, as `search`.
   */
  async withText(workspaceId: string, scope: ReaderScope, query: ParsedQuery, limit: number): Promise<ResultText[]> {
    if (!scope.documentKinds.length || !isUuid(workspaceId) || limit < 1) return [];
    const rows = await this.bestRows(workspaceId, scope, query, Math.min(limit, MAX_RESULTS), null);
    return this.describe(workspaceId, rows, hitPattern(query));
  }

  /** Each result's best visible row, best first: `limit` of them, after `cursor`. */
  private async bestRows(workspaceId: string, scope: ReaderScope, query: ParsedQuery, limit: number, cursor: SearchCursor | null): Promise<BestRow[]> {
    const chatsAllowed = scope.chats.kind !== 'none' && isUuid(scope.userId);
    const onlyChat = scope.chats.kind === 'one' ? scope.chats.chatId : null;
    const rows: BestRow[] = await this.dataSource.query(
      `WITH q AS (SELECT to_tsquery('simple', $2::text) AS query),
       matched AS (
         SELECT d.id, d.kind, d.node_id, d.root_id, d.chat_id, d.message_id, d.task_id, d.source_id, d.updated_at,
                ts_rank_cd(d.tsv, q.query, 1) AS rank
         FROM search_documents d, q
         WHERE d.workspace_id = $1::uuid AND d.kind = ANY($3::text[]) AND d.tsv @@ q.query
       ),
       visible AS (
         SELECT m.id, m.rank, m.updated_at, 'n:' || m.node_id::text AS key
         FROM matched m
         WHERE m.kind IN ('file', 'task') AND m.node_id IS NOT NULL AND m.root_id IS NOT NULL
           AND ($4::boolean OR m.root_id = ANY($5::uuid[]))
         UNION ALL
         SELECT m.id, m.rank, m.updated_at, 'n:' || own.node_id::text
         FROM matched m
         JOIN task_ids ti ON ti.workspace_id = $1::uuid AND ti.task_id = m.task_id
         JOIN LATERAL (
           SELECT t.node_id FROM search_documents t
           WHERE t.workspace_id = $1::uuid AND t.kind = 'task' AND t.part = 0 AND t.task_id = m.task_id AND t.root_id = ti.root_id
           ORDER BY (t.node_id = ti.node_id) DESC NULLS LAST, t.node_id
           LIMIT 1
         ) own ON true
         WHERE m.kind IN ('comment', 'run') AND ($4::boolean OR ti.root_id = ANY($5::uuid[]))
           -- A task run that used someone's own account shows its summary only to that person
           -- (contracts/plugins.md, "Task runs"; sharing/lib/plugin-uses.ts, taskRunPluginReader),
           -- and an account gone since only to the run's person.
           AND (m.kind <> 'run' OR NOT EXISTS (
             SELECT 1 FROM run_roots rr
               CROSS JOIN LATERAL unnest(rr.plugins) AS p("account")
               LEFT JOIN plugin_accounts a ON a.id = p."account"
               JOIN runs r ON r.id = rr.run_id
             WHERE rr.run_id::text = m.source_id AND ${ACCOUNT_USE_ROWS}
               AND ((a.id IS NULL AND r.started_by IS DISTINCT FROM $8::uuid)
                 OR (a.id IS NOT NULL AND a.owner_kind IS DISTINCT FROM 'workspace' AND a.owner_user_id IS DISTINCT FROM $8::uuid))
           ))
         UNION ALL
         SELECT m.id, m.rank, m.updated_at, 'c:' || m.chat_id::text
         FROM matched m
         JOIN chats c ON c.id = m.chat_id AND c.workspace_id = $1::uuid AND c.deleted_at IS NULL
         LEFT JOIN chat_messages cm ON cm.id = m.message_id AND cm.chat_id = m.chat_id
         WHERE m.kind IN ('chat', 'message') AND $6::boolean AND ($7::uuid IS NULL OR m.chat_id = $7::uuid)
           AND (c.created_by = $8::uuid OR EXISTS (SELECT 1 FROM chat_members mem WHERE mem.chat_id = c.id AND mem.user_id = $8::uuid))
           AND (m.kind = 'chat' OR (cm.id IS NOT NULL AND cm.delivery_state IS DISTINCT FROM 'removed' AND (
             (cm.role = 'user' AND cm.plugin_uses <@ $14::uuid[] AND (cm.source_uses IS NULL OR cm.source_uses <@ $13::text[])
               AND ((cm.source_roots IS NULL AND NOT ${unplacedNewsSql('cm')}) OR ${OPENS_ITS_FOLDERS}))
             OR (cm.role = 'assistant' AND ${OPENS_ITS_FOLDERS} AND (
               (cm.source_uses IS NOT NULL AND cm.source_uses <@ $13::text[])
               OR (cm.source_uses IS NULL AND cm.author_user_id = $8::uuid)
             ) AND cm.plugin_uses <@ $14::uuid[]
               -- An answer opened as a chat: only for readers of every chat it quoted (contracts/chat-sharing.md).
               AND NOT EXISTS (
                 SELECT 1 FROM unnest(cm.source_chats) AS q("chat_id")
                 WHERE NOT EXISTS (
                   SELECT 1 FROM chats qc WHERE qc.id = q."chat_id" AND qc.workspace_id = $1::uuid AND qc.deleted_at IS NULL
                     AND (qc.created_by = $8::uuid OR EXISTS (SELECT 1 FROM chat_members qm WHERE qm.chat_id = qc.id AND qm.user_id = $8::uuid))
                 )
               ))
           )))
       ),
       best AS (
         SELECT DISTINCT ON (key) key, id, rank, updated_at FROM visible ORDER BY key, rank DESC, updated_at DESC, id
       )
       SELECT b.key, b.rank::text AS rank_text, to_jsonb(b.updated_at) #>> '{}' AS updated_at_text, b.updated_at,
              d.kind, d.node_id, d.root_id, d.chat_id, d.message_id, d.comment_id, d.task_id, d.source_id, d.title, d.path, d.body
       FROM best b JOIN search_documents d ON d.id = b.id
       WHERE $9::real IS NULL OR (b.rank, b.updated_at, b.key) < ($9::real, $10::timestamptz, $11::text)
       ORDER BY b.rank DESC, b.updated_at DESC, b.key DESC
       LIMIT $12`,
      [
        workspaceId,
        query.tsquery,
        scope.documentKinds,
        scope.all,
        scope.roots.filter(isUuid),
        chatsAllowed,
        onlyChat,
        isUuid(scope.userId) ? scope.userId : null,
        cursor?.rank ?? null,
        cursor?.updatedAt ?? null,
        cursor?.key ?? null,
        limit,
        chatsAllowed ? await this.sourceUses.visibleKeys(workspaceId, scope.userId) : [],
        // The app accounts the reader could use: an agent's message after a call on another is hidden from them (contracts/chat-sharing.md, "Plugins").
        chatsAllowed && isUuid(scope.userId) ? await this.pluginUses.usable(workspaceId, scope.userId) : [],
      ],
    );
    return rows;
  }

  /**
   * Results from their best rows: the task a comment is on, team names, task statuses and chat
   * titles. Snippets come from the rows' readable text (contracts/search.md, "Readable text").
   */
  private async describe(workspaceId: string, rows: BestRow[], pattern: RegExp): Promise<ResultText[]> {
    if (!rows.length) return [];
    const taskNodes = rows.filter((row) => row.kind === 'comment' || row.kind === 'run').map((row) => row.key.slice(2));
    const nodeIds = [...new Set([...rows.map((row) => row.node_id).filter((id): id is string => !!id), ...taskNodes])];
    const chatIds = [...new Set(rows.map((row) => row.chat_id).filter((id): id is string => !!id))];
    const [tasks, teams, statuses, chats] = (await Promise.all([
      taskNodes.length
        ? this.dataSource.query(
            `SELECT node_id, title, path, root_id, task_id, updated_at FROM search_documents WHERE kind = 'task' AND part = 0 AND node_id = ANY($1::uuid[])`,
            [taskNodes],
          )
        : [],
      this.dataSource.query(`SELECT id, name, root_id FROM teams WHERE workspace_id = $1`, [workspaceId]),
      nodeIds.length ? this.dataSource.query(`SELECT node_id, status FROM task_index WHERE node_id = ANY($1::uuid[])`, [nodeIds]) : [],
      chatIds.length ? this.dataSource.query(`SELECT id, title FROM chats WHERE id = ANY($1::uuid[])`, [chatIds]) : [],
    ])) as [
      Array<{ node_id: string; title: string; path: string; root_id: string; task_id: string | null; updated_at: Date }>,
      Array<{ id: string; name: string; root_id: string }>,
      Array<{ node_id: string; status: string | null }>,
      Array<{ id: string; title: string | null }>,
    ];
    const taskByNode = new Map(tasks.map((task) => [task.node_id, task]));
    const teamByRoot = new Map(teams.map((team) => [team.root_id, team]));
    const statusByNode = new Map(statuses.map((row) => [row.node_id, row.status]));
    const chatById = new Map(chats.map((chat) => [chat.id, chat]));

    return rows.map((row): ResultText => {
      const text = readableText(row.body, formatOf(row.kind, row.title));
      const read = (hit: SearchHit, rootId: string | null): ResultText => ({ hit, text, rootId });
      const kind = resultKindOf(row.kind);
      const base = {
        kind,
        title: null,
        path: null,
        nodeId: null,
        taskId: null,
        chatId: null,
        messageId: null,
        commentId: null,
        teamId: null,
        teamName: null,
        status: null,
        updatedAt: new Date(row.updated_at).toISOString(),
      };
      if (row.kind === 'chat' || row.kind === 'message') {
        const title = chatById.get(row.chat_id!)?.title ?? null;
        const inMessage = row.kind === 'message';
        return read(
          {
            ...base,
            title,
            chatId: row.chat_id,
            messageId: inMessage ? row.message_id : null,
            matchedIn: inMessage ? 'message' : 'title',
            snippet: inMessage ? (snippetOf(text, pattern) ?? plainSnippet(text)) : (snippetOf(row.title, pattern) ?? plainSnippet(row.title)),
          },
          null,
        );
      }
      // A file or a task file: the row itself, or for a comment the task file it is on.
      const owner = row.kind === 'comment' || row.kind === 'run' ? taskByNode.get(row.key.slice(2)) : null;
      const nodeId = owner ? owner.node_id : row.node_id;
      const rootId = owner ? owner.root_id : row.root_id;
      const team = rootId ? teamByRoot.get(rootId) : undefined;
      const title = owner ? owner.title : row.title;
      const taskId = owner ? owner.task_id : row.task_id;
      const shared = {
        ...base,
        title,
        path: owner ? owner.path : row.path,
        nodeId,
        taskId: kind === 'task' ? taskId : null,
        teamId: team?.id ?? null,
        teamName: team?.name ?? null,
        status: kind === 'task' && nodeId ? (statusByNode.get(nodeId) ?? null) : null,
      };
      if (row.kind === 'run') {
        return { ...read({ ...shared, matchedIn: 'run', snippet: snippetOf(text, pattern) ?? plainSnippet(text) }, rootId), runId: row.source_id };
      }
      if (row.kind === 'comment') {
        return read({ ...shared, commentId: row.comment_id, matchedIn: 'comment', snippet: snippetOf(text, pattern) ?? plainSnippet(text) }, rootId);
      }
      const { matchedIn, snippet } = fileSnippet(row, text, pattern);
      return read({ ...shared, matchedIn, snippet }, rootId);
    });
  }
}

/** Where a file's or task file's hit is, and its snippet: the readable text first, then the name or title, then the folder. */
function fileSnippet(row: BestRow, text: string, pattern: RegExp): { matchedIn: MatchedIn; snippet: SnippetPart[] } {
  const task = row.kind === 'task';
  const fromBody = snippetOf(text, pattern);
  if (fromBody) return { matchedIn: task ? 'description' : 'content', snippet: fromBody };
  const title = task && row.task_id ? `${row.task_id} ${row.title}` : row.title;
  const fromTitle = snippetOf(title, pattern);
  if (fromTitle) return { matchedIn: task ? 'title' : 'name', snippet: fromTitle };
  if (row.path && hasHit(row.path, pattern)) return { matchedIn: 'path', snippet: snippetOf(row.path, pattern)! };
  // Postgres matched words a snippet can't point at: show the start of what matched.
  return { matchedIn: task ? 'title' : 'name', snippet: plainSnippet(title) };
}

/** A cursor from a client, or null. */
export const cursorFrom = (value: string | undefined | null): SearchCursor | null => (value ? decodeCursor(value) : null);
