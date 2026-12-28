import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { chatUrl, fileUrl, taskUrl } from '../../common/lib/app-links.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import type { RootAccess } from '../../sharing/lib/hidden-parts.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { type MemoryScope, parseShareTo, parseSource, type SourceRef, userOfRef } from '../lib/memory-scope.js';
import {
  limitsOf,
  type MemoryNoteView,
  type MemoryView,
  memoryUrl,
  NOTE_DAYS,
  type Named,
  type PartView,
  type PersonView,
  RESTORE_DAYS,
  type ShareToView,
  type SourceView,
  sourceTitle,
  type SuggestionView,
  UNDO_DAYS,
  within,
} from '../lib/memory-views.js';
import { type MemoryFactRow, type MemoryFileRow, MemoryIndexService, type MemoryReader } from './memory-index.service.js';

/** One reader in one workspace: what they can open, and what links need. */
export interface ReaderContext {
  workspaceId: string;
  workspaceName: string;
  slug: string;
  userId: string;
  role: WorkspaceRole;
  access: RootAccess;
  /** The workspace's teams by id. */
  teams: ReadonlyMap<string, { id: string; name: string; rootId: string; general: boolean }>;
  /** The reader's own person root, if any. */
  ownRoot: string | null;
}

/** A memory_notes row. */
export interface NoteRow {
  id: string;
  workspace_id: string;
  chat_id: string | null;
  task_id: string | null;
  run_id: string | null;
  memory_id: string | null;
  suggestion_id: string | null;
  action: 'saved' | 'replaced' | 'suggested' | 'kept_personal';
  scope: MemoryScope;
  scope_key: string;
  team_id: string | null;
  project_id: string | null;
  user_id: string;
  text: string | null;
  was: string | null;
  share_to: string | null;
  hidden: boolean;
  created_at: Date;
  undone_at: Date | null;
}

/** A memory_suggestions row. */
export interface SuggestionRow {
  id: string;
  workspace_id: string;
  scope: 'workspace' | 'team' | 'project';
  team_id: string | null;
  project_id: string | null;
  scope_key: string;
  text: string;
  fact_kind: string;
  since: string;
  replaces: string | null;
  source: string | null;
  asker_id: string;
  asker_agent: { id: string; name: string } | null;
  run_id: string | null;
  chat_id: string | null;
  task_id: string | null;
  from: SuggestionView['from'];
  status: SuggestionView['status'];
  decided_by: string | null;
  memory_id: string | null;
  fingerprint: string;
  reason: string | null;
  created_at: Date;
  expires_at: Date;
  handled_at: Date | null;
}

const iso = (at: Date | string | null | undefined): string | null => (at ? new Date(at).toISOString() : null);
const lastName = (path: string | null | undefined) => (path ? (path.split('/').filter(Boolean).at(-1) ?? path) : null);

/**
 * Memory's shapes for one reader (contracts/memory.md, "Shapes"): every source is checked for the
 * reader each time it is shown, as a search result is ("From a chat" with no title, id or link when
 * they can't open it), names of people and places resolved, and what the reader may do.
 */
@Injectable()
export class MemoryViewsService {
  private readonly webUrl: string;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly index: MemoryIndexService,
    @InjectEnv() env: Env,
  ) {
    this.webUrl = env.WEB_URL;
  }

  /** A reader's context: their access now, the workspace's teams, their own Private. */
  async context(workspace: { id: string; name: string; slug: string }, userId: string, role: WorkspaceRole): Promise<ReaderContext> {
    const [access, teams, roots] = await Promise.all([
      this.shareRoots.accessOf(workspace.id, userId),
      this.db.query(`SELECT "id", "name", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 ORDER BY "is_general" DESC, lower("name"), "id"`, [workspace.id]) as Promise<
        Array<{ id: string; name: string; root_id: string; is_general: boolean }>
      >,
      this.db.query(`SELECT "root_id" FROM "person_roots" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspace.id, userId]) as Promise<Array<{ root_id: string }>>,
    ]);
    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      slug: workspace.slug,
      userId,
      role,
      access,
      teams: new Map(teams.map((team) => [team.id, { id: team.id, name: team.name, rootId: team.root_id, general: team.is_general }])),
      ownRoot: roots[0]?.root_id ?? null,
    };
  }

  reader(ctx: ReaderContext): MemoryReader {
    return { workspaceId: ctx.workspaceId, userId: ctx.userId, access: ctx.access };
  }

  /** Whether the reader opens a share root: a team folder by their access, their own Private, nothing else. */
  canOpenRoot(ctx: ReaderContext, rootId: string | null | undefined): boolean {
    if (!rootId) return false;
    if (rootId === ctx.ownRoot) return true;
    const team = [...ctx.teams.values()].find((candidate) => candidate.rootId === rootId);
    if (!team) return false;
    return ctx.access.all || ctx.access.roots.has(rootId);
  }

  /** Who may change a file: the workspace's, owners and admins; a teamspace's or project's, who opens its folder; a person's, them. */
  canEditFile(ctx: ReaderContext, file: { scope: MemoryScope; root_id?: string | null; rootId?: string | null; user_id?: string | null; userId?: string | null; team_id?: string | null; teamId?: string | null }): boolean {
    if (file.scope === 'workspace') return ctx.role !== 'member';
    if (file.scope === 'personal') return (file.user_id ?? file.userId) === ctx.userId;
    const teamId = file.team_id ?? file.teamId ?? null;
    const rootId = file.root_id ?? file.rootId ?? (teamId ? ctx.teams.get(teamId)?.rootId : null);
    return !!rootId && (ctx.access.all || ctx.access.roots.has(rootId));
  }

  /** Whether the reader can open a scope's file (for notes and suggestions, which name a scope). */
  canOpenScope(ctx: ReaderContext, scope: MemoryScope, teamId: string | null, userId: string | null): boolean {
    if (scope === 'workspace') return true;
    if (scope === 'personal') return userId === ctx.userId;
    const team = teamId ? ctx.teams.get(teamId) : null;
    return !!team && (ctx.access.all || ctx.access.roots.has(team.rootId));
  }

  teamOf(ctx: ReaderContext, teamId: string | null): Named | null {
    const team = teamId ? ctx.teams.get(teamId) : null;
    return team ? { id: team.id, name: team.name } : null;
  }

  async projects(ids: readonly (string | null)[]): Promise<Map<string, Named>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && isUuid(id)))];
    if (!wanted.length) return new Map();
    const rows: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "project_index" WHERE "id" = ANY($1::uuid[])`, [wanted]);
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name }]));
  }

  async people(ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && isUuid(id)))];
    if (!wanted.length) return new Map();
    const rows: Array<{ id: string; name: string; email: string }> = await this.db.query(`SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`, [wanted]);
    return new Map(rows.map((row) => [row.id, row.name?.trim() || row.email]));
  }

  /** The workspace's members among `ids`, by name: anyone else is "a former member". */
  async members(workspaceId: string, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && isUuid(id)))];
    if (!wanted.length) return new Map();
    const rows: Array<{ id: string; name: string; email: string }> = await this.db.query(
      `SELECT u."id", u."name", u."email" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $1 WHERE u."id" = ANY($2::uuid[])`,
      [workspaceId, wanted],
    );
    return new Map(rows.map((row) => [row.id, row.name?.trim() || row.email]));
  }

  /** A person as memory names them: a former member keeps no id. */
  static personOf(names: ReadonlyMap<string, string>, userId: string): PersonView {
    const name = names.get(userId);
    return name ? { userId, name } : { userId: null, name: 'a former member' };
  }

  /** A `shareTo` as its person sees it, or null. */
  shareToView(ctx: ReaderContext, value: string | null, projects: ReadonlyMap<string, Named>): ShareToView | null {
    const share = parseShareTo(value);
    if (!share) return null;
    if (share.scope === 'workspace') return { scope: 'workspace', team: null, project: null };
    if (share.scope === 'team') return { scope: 'team', team: this.teamOf(ctx, share.id), project: null };
    const project = share.id ? (projects.get(share.id) ?? null) : null;
    return { scope: 'project', team: null, project };
  }

  // --- sources -------------------------------------------------------------------------------

  /** Each source as the reader sees it, by its typed link. */
  async sources(ctx: ReaderContext, refs: ReadonlyArray<SourceRef | null>): Promise<Map<string, SourceView>> {
    const out = new Map<string, SourceView>();
    const byType = (type: SourceRef['type']) => [...new Set(refs.filter((ref): ref is SourceRef => !!ref && ref.type === type).map((ref) => ref.id))].filter(isUuid);
    const closed = (ref: SourceRef): SourceView => ({ type: ref.type, open: false });
    const keyOf = (ref: SourceRef) => `${ref.type}:${ref.id}`;
    const ws = ctx.workspaceId;

    const chats = byType('chat');
    const runs = byType('run');
    const runRows: Array<{ id: string; kind: string; task_id: string | null; chat_id: string | null; agent_name: string | null }> = runs.length
      ? await this.db.query(`SELECT "id", "kind", "task_id", "chat_id", "agent"->>'name' AS "agent_name" FROM "runs" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`, [ws, runs])
      : [];
    const commentRows: Array<{ id: string; task_id: string; author_name: string }> = byType('comment').length
      ? await this.db.query(`SELECT "id", "task_id", "author_name" FROM "task_comments" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`, [ws, byType('comment')])
      : [];
    const chatIds = [...new Set([...chats, ...runRows.map((run) => run.chat_id).filter((id): id is string => !!id)])];
    const chatRows: Array<{ id: string; title: string | null; created_by: string; member: boolean }> = chatIds.length
      ? await this.db.query(
          `SELECT c."id", c."title", c."created_by", EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $3) AS "member"
           FROM "chats" c WHERE c."workspace_id" = $1 AND c."id" = ANY($2::uuid[]) AND c."deleted_at" IS NULL`,
          [ws, chatIds, ctx.userId],
        )
      : [];
    const chatById = new Map(chatRows.map((chat) => [chat.id, chat]));
    const chatOpen = (chatId: string | null) => {
      const chat = chatId ? chatById.get(chatId) : null;
      return !!chat && (chat.created_by === ctx.userId || chat.member);
    };
    const taskIds = [
      ...new Set([
        ...refs.filter((ref): ref is SourceRef => !!ref && ref.type === 'task').map((ref) => ref.id),
        ...runRows.map((run) => run.task_id).filter((id): id is string => !!id),
        ...commentRows.map((comment) => comment.task_id),
      ]),
    ];
    const taskRows: Array<{ task_id: string; root_id: string; title: string | null }> = taskIds.length
      ? await this.db.query(
          `SELECT i."task_id", i."root_id", (SELECT t."title" FROM "task_index" t WHERE t."workspace_id" = i."workspace_id" AND t."task_id" = i."task_id" AND t."root_id" = i."root_id" LIMIT 1) AS "title"
           FROM "task_ids" i WHERE i."workspace_id" = $1 AND i."task_id" = ANY($2::text[])`,
          [ws, taskIds],
        )
      : [];
    const taskById = new Map(taskRows.map((task) => [task.task_id, task]));
    const taskOpen = (taskId: string | null) => {
      const task = taskId ? taskById.get(taskId) : null;
      return !!task && this.canOpenRoot(ctx, task.root_id);
    };
    const fileIds = byType('file');
    const fileRows: Array<{ node_id: string; root_id: string | null; path: string | null }> = fileIds.length
      ? await this.db.query(
          `SELECT DISTINCT ON ("node_id") "node_id", "root_id", "path" FROM (
             SELECT "node_id", "root_id", "path" FROM "search_documents" WHERE "workspace_id" = $1 AND "node_id" = ANY($2::uuid[])
             UNION ALL SELECT "node_id", "root_id", "path" FROM "memory_files" WHERE "workspace_id" = $1 AND "node_id" = ANY($2::uuid[])
           ) f ORDER BY "node_id"`,
          [ws, fileIds],
        )
      : [];
    const fileById = new Map(fileRows.map((file) => [file.node_id, file]));
    // Only the workspace's members are named: a line typed with someone else's id names no one (security review 2026-12-08).
    const people = await this.members(ws, refs.filter((ref): ref is SourceRef => !!ref && ref.type === 'person').map((ref) => ref.id));

    for (const ref of refs) {
      if (!ref || out.has(keyOf(ref))) continue;
      switch (ref.type) {
        case 'chat': {
          const chat = chatById.get(ref.id);
          out.set(keyOf(ref), chat && chatOpen(ref.id) ? { type: 'chat', id: ref.id, title: sourceTitle('chat', { title: chat.title }), url: chatUrl(this.webUrl, ctx.slug, { id: chat.id, title: chat.title }), open: true } : closed(ref));
          break;
        }
        case 'run': {
          const run = runRows.find((row) => row.id === ref.id);
          const open = !!run && (run.task_id ? taskOpen(run.task_id) : chatOpen(run.chat_id));
          if (!run || !open) {
            out.set(keyOf(ref), closed(ref));
            break;
          }
          const task = run.task_id ? taskById.get(run.task_id) : null;
          const chat = run.chat_id ? chatById.get(run.chat_id) : null;
          const url = run.task_id ? taskUrl(this.webUrl, ctx.slug, { id: run.task_id, title: task?.title ?? null }) : chat ? chatUrl(this.webUrl, ctx.slug, { id: chat.id, title: chat.title }) : null;
          out.set(keyOf(ref), { type: 'run', id: ref.id, title: sourceTitle('run', { agentName: run.agent_name, taskId: run.task_id }), url, open: true });
          break;
        }
        case 'task': {
          const task = taskById.get(ref.id);
          out.set(keyOf(ref), task && taskOpen(ref.id) ? { type: 'task', id: ref.id, title: sourceTitle('task', { taskId: ref.id }), url: taskUrl(this.webUrl, ctx.slug, { id: ref.id, title: task.title }), open: true } : closed(ref));
          break;
        }
        case 'comment': {
          const comment = commentRows.find((row) => row.id === ref.id);
          const task = comment ? taskById.get(comment.task_id) : null;
          out.set(
            keyOf(ref),
            comment && taskOpen(comment.task_id)
              ? { type: 'comment', id: ref.id, title: sourceTitle('comment', { author: comment.author_name, taskId: comment.task_id }), url: taskUrl(this.webUrl, ctx.slug, { id: comment.task_id, title: task?.title ?? null }), open: true }
              : closed(ref),
          );
          break;
        }
        case 'file': {
          const file = fileById.get(ref.id);
          const name = lastName(file?.path) ?? 'A file';
          out.set(keyOf(ref), file && this.canOpenRoot(ctx, file.root_id) ? { type: 'file', id: ref.id, title: sourceTitle('file', { name }), url: fileUrl(this.webUrl, ctx.slug, { id: ref.id, name }), open: true } : closed(ref));
          break;
        }
        case 'person':
          // A member's name is never hidden.
          out.set(keyOf(ref), { type: 'person', id: ref.id, title: sourceTitle('person', { name: people.get(ref.id) ?? null }), url: null, open: true });
          break;
      }
    }
    return out;
  }

  // --- memories ------------------------------------------------------------------------------

  /** Facts as Memory, for the reader. */
  async memories(ctx: ReaderContext, rows: readonly MemoryFactRow[]): Promise<MemoryView[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.memory_id);
    const [sources, projects, people, notes] = await Promise.all([
      this.sources(ctx, rows.map((row) => (row.source ? { type: row.source.type, id: row.source.id, sub: row.source.sub ?? null } : null))),
      this.projects(rows.map((row) => row.project_id)),
      this.members(ctx.workspaceId, rows.flatMap((row) => row.confirmed_by.map(userOfRef))),
      this.db.query(
        `SELECT DISTINCT ON ("memory_id") "memory_id", "user_id", "created_at", "action" FROM "memory_notes"
         WHERE "workspace_id" = $1 AND "memory_id" = ANY($2::text[]) AND "action" <> 'suggested' AND "created_at" > now() - make_interval(days => $3)
         ORDER BY "memory_id", "created_at" DESC`,
        [ctx.workspaceId, ids, NOTE_DAYS],
      ) as Promise<Array<{ memory_id: string; user_id: string; created_at: Date; action: string }>>,
    ]);
    const noteOf = new Map(notes.map((note) => [note.memory_id, note]));
    const shareProjects = await this.projects(rows.map((row) => (row.scope === 'personal' && row.user_id === ctx.userId ? (parseShareTo(row.share_to)?.scope === 'project' ? parseShareTo(row.share_to)!.id : null) : null)));
    return rows.map((row) => {
      const source = row.source ? (sources.get(`${row.source.type}:${row.source.id}`) ?? null) : null;
      const canEdit = this.canEditFile(ctx, row);
      const note = noteOf.get(row.memory_id);
      const fromMyWork = !!note && note.user_id === ctx.userId && within(note.created_at, UNDO_DAYS);
      const mine = row.scope === 'personal' && row.user_id === ctx.userId;
      const view: MemoryView = {
        id: row.memory_id,
        text: row.text,
        kind: row.kind,
        scope: row.scope,
        team: this.teamOf(ctx, row.team_id),
        project: row.project_id ? (projects.get(row.project_id) ?? null) : null,
        path: row.path,
        section: row.section,
        since: row.since,
        until: row.until,
        source,
        confirmedBy: row.confirmed_by
          .map(userOfRef)
          .filter((id): id is string => !!id)
          .map((userId) => MemoryViewsService.personOf(people, userId)),
        addedBy: row.added_by ? { userId: row.added_by.userId, name: row.added_by.name, agent: row.added_by.agent } : null,
        savedAt: note ? iso(note.created_at) : null,
        replaces: row.replaces,
        secret: row.secret,
        url: memoryUrl(this.webUrl, ctx.slug, row.memory_id),
        canEdit,
        canUndo: canEdit || fromMyWork,
      };
      if (mine) {
        view.shareTo = this.shareToView(ctx, row.share_to, shareProjects);
        view.hidden = row.hidden;
      }
      return view;
    });
  }

  /** A memory file as a Part, its facts already read for the reader. */
  async part(ctx: ReaderContext, file: Pick<MemoryFileRow, 'scope' | 'team_id' | 'project_id' | 'user_id' | 'path' | 'node_id' | 'version' | 'problem' | 'root_id'>, facts: MemoryView[], past: MemoryView[], pastCount: number): Promise<PartView> {
    const project = file.project_id ? ((await this.projects([file.project_id])).get(file.project_id) ?? null) : null;
    return {
      scope: file.scope,
      team: this.teamOf(ctx, file.team_id),
      project,
      path: file.path,
      nodeId: file.node_id,
      version: file.version,
      canEdit: this.canEditFile(ctx, file),
      facts,
      past,
      pastCount,
      limits: limitsOf(file.scope),
      problem: file.problem,
    };
  }

  // --- suggestions ---------------------------------------------------------------------------

  async suggestions(ctx: ReaderContext, rows: readonly SuggestionRow[]): Promise<SuggestionView[]> {
    if (!rows.length) return [];
    const [sources, projects, people, replaced] = await Promise.all([
      this.sources(ctx, rows.map((row) => parseSource(row.source))),
      this.projects(rows.map((row) => row.project_id)),
      this.people(rows.flatMap((row) => [row.asker_id, row.decided_by])),
      this.db.query(
        `SELECT DISTINCT ON (m."memory_id") m."memory_id", m."text" FROM "memory_facts" m WHERE m."workspace_id" = $1 AND m."memory_id" = ANY($2::text[]) ORDER BY m."memory_id", m."section"`,
        [ctx.workspaceId, rows.map((row) => row.replaces).filter((id): id is string => !!id)],
      ) as Promise<Array<{ memory_id: string; text: string }>>,
    ]);
    const replacedText = new Map(replaced.map((row) => [row.memory_id, row.text]));
    return rows.map((row) => {
      const ref = parseSource(row.source);
      return {
        id: row.id,
        kind: 'memory_suggestion',
        scope: row.scope,
        team: this.teamOf(ctx, row.team_id),
        project: row.project_id ? (projects.get(row.project_id) ?? null) : null,
        text: row.text,
        factKind: row.fact_kind,
        since: String(row.since).slice(0, 10),
        replaces: row.replaces,
        replacesText: row.replaces ? (replacedText.get(row.replaces) ?? null) : null,
        source: ref ? (sources.get(`${ref.type}:${ref.id}`) ?? null) : null,
        asker: { person: { userId: row.asker_id, name: people.get(row.asker_id) ?? 'a former member' }, agent: row.asker_agent, runId: row.run_id },
        from: row.from,
        status: row.status,
        decidedBy: row.decided_by ? { userId: row.decided_by, name: people.get(row.decided_by) ?? 'a former member' } : null,
        memoryId: row.memory_id,
        reason: row.reason,
        canAnswer: row.status === 'pending' && this.canEditFile(ctx, { scope: row.scope, team_id: row.team_id }),
        createdAt: iso(row.created_at)!,
        expiresAt: iso(row.expires_at)!,
        handledAt: iso(row.handled_at),
      };
    });
  }

  // --- notes ---------------------------------------------------------------------------------

  /**
   * What was suggested or saved for a project goes with it: each row's team folder is the one its
   * project is in now, and none once that is someone's Private. A row from the reader's own work
   * stays theirs, as it was.
   */
  async placed<T extends { scope: MemoryScope; team_id: string | null; project_id: string | null; asker_id?: string; user_id?: string }>(ctx: ReaderContext, rows: readonly T[]): Promise<T[]> {
    const follows = (row: T) => row.scope === 'project' && (row.asker_id ?? row.user_id) !== ctx.userId;
    const ids = [...new Set(rows.filter(follows).map((row) => row.project_id))];
    if (!ids.length) return [...rows];
    const found: Array<{ id: string; team_id: string }> = await this.db.query(
      `SELECT p."id", t."id" AS "team_id" FROM "project_index" p JOIN "teams" t ON t."root_id" = p."root_id" WHERE p."id" = ANY($1::uuid[])`,
      [ids],
    );
    const teams = new Map(found.map((project) => [project.id, project.team_id]));
    return rows.map((row) => (follows(row) ? { ...row, team_id: teams.get(row.project_id ?? '') ?? null } : row));
  }

  /** Whether the reader sees a note: personal ones (and hidden ones) their person only; shared ones who can open the file. */
  seesNote(ctx: ReaderContext, note: NoteRow): boolean {
    if (note.scope === 'personal' || note.action === 'kept_personal' || note.hidden) return note.user_id === ctx.userId;
    return this.canOpenScope(ctx, note.scope, note.team_id, null);
  }

  async notes(ctx: ReaderContext, rows: readonly NoteRow[]): Promise<MemoryNoteView[]> {
    const seen = (await this.placed(ctx, rows)).filter((row) => this.seesNote(ctx, row));
    if (!seen.length) return [];
    const memoryIds = [...new Set(seen.map((row) => row.memory_id).filter((id): id is string => !!id))];
    const suggestionIds = [...new Set(seen.map((row) => row.suggestion_id).filter((id): id is string => !!id))];
    const [projects, facts, suggestions] = await Promise.all([
      this.projects(seen.map((row) => row.project_id)),
      memoryIds.length ? this.index.facts(this.reader(ctx), { memoryIds, section: 'both' }) : Promise.resolve([] as MemoryFactRow[]),
      suggestionIds.length
        ? (this.db.query(`SELECT "id", "text", "status" FROM "memory_suggestions" WHERE "id" = ANY($1::uuid[])`, [suggestionIds]) as Promise<Array<{ id: string; text: string; status: SuggestionView['status'] }>>)
        : Promise.resolve([]),
    ]);
    const views = new Map((await this.memories(ctx, facts)).map((view) => [view.id, view]));
    const suggestionOf = new Map(suggestions.map((row) => [row.id, row]));
    return seen.map((row) => {
      const team = this.teamOf(ctx, row.team_id);
      const project = row.project_id ? (projects.get(row.project_id) ?? null) : null;
      const undone = !!row.undone_at || (!!row.memory_id && !views.has(row.memory_id) && row.action !== 'suggested');
      const memory = row.memory_id ? (views.get(row.memory_id) ?? this.goneMemory(ctx, row, team, project)) : null;
      const suggestion = row.suggestion_id ? (suggestionOf.get(row.suggestion_id) ?? null) : null;
      return {
        id: row.id,
        at: iso(row.created_at)!,
        action: row.action,
        scope: row.scope,
        team,
        project,
        memory,
        suggestion: suggestion ? { id: suggestion.id, text: suggestion.text, status: suggestion.status } : null,
        text: row.text ?? suggestion?.text ?? '',
        replacedText: row.was,
        runId: row.run_id,
        undone,
      };
    });
  }

  /**
   * The Memory of a note whose fact is gone from its file (forgotten): only what the line needs,
   * its id for Restore, which is open to who could forget it.
   */
  private goneMemory(ctx: ReaderContext, row: NoteRow, team: Named | null, project: Named | null): MemoryView {
    const canEdit = this.canEditFile(ctx, { scope: row.scope, team_id: row.team_id, user_id: row.user_id });
    return {
      id: row.memory_id!,
      text: row.text ?? '',
      kind: 'fact',
      scope: row.scope,
      team,
      project,
      path: '',
      section: 'current',
      since: iso(row.created_at)!.slice(0, 10),
      until: null,
      source: null,
      confirmedBy: [],
      addedBy: null,
      savedAt: iso(row.created_at),
      replaces: null,
      secret: false,
      url: memoryUrl(this.webUrl, ctx.slug, row.memory_id!),
      canEdit: false,
      canUndo: canEdit || (row.user_id === ctx.userId && within(row.created_at, RESTORE_DAYS)),
    };
  }

  /** People as names, for `forgottenBy`. */
  async person(userId: string | null): Promise<PersonView | null> {
    if (!userId) return null;
    const names = await this.people([userId]);
    return { userId, name: names.get(userId) ?? 'a former member' };
  }
}
