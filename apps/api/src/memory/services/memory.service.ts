import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { factLine, type MemoryEdit, parseMemoryFile } from '../lib/memory-file.js';
import { newMemoryId } from '../lib/memory-ids.js';
import { FACT_MAX_CHARS, type FactKind, isFactKind, MAX_CURRENT_WORKSPACE } from '../lib/memory-limits.js';
import { type MemoryScope, parseShareTo, type ScopeRef, scopeKey, sourceText, userRef } from '../lib/memory-scope.js';
import {
  limitsOf,
  type MemoryNoteView,
  type MemoryView,
  type PartView,
  type PersonView,
  RESTORE_DAYS,
  SIGNED_IN_ONLY,
  type SuggestionView,
  UNDO_DAYS,
  within,
} from '../lib/memory-views.js';
import { NEVER_STORE_MESSAGES, neverStore } from '../lib/never-store.js';
import { MemoryBackfillService } from './memory-backfill.service.js';
import { MemoryFilesService, type MemoryTarget, StaleStore, type WorkspaceMemoryVersion } from './memory-files.service.js';
import { type MemoryFactRow, type MemoryFileRow, MemoryIndexService } from './memory-index.service.js';
import { type MemorySettingsPatch, MemorySettingsService, type MemorySettingsView } from './memory-settings.service.js';
import { type MemoryAuthor, OTTERFLO_AGENT } from './memory-storage.service.js';
import { MemorySuggestionsService } from './memory-suggestions.service.js';
import { type NoteRow, type ReaderContext, MemoryViewsService } from './memory-views.service.js';
import { cleanFactText, MemoryWriterService } from './memory-writer.service.js';

/** `GET …/memory` query. */
export interface ListQuery {
  scope?: MemoryScope;
  teamId?: string;
  projectId?: string;
  past?: boolean;
  q?: string;
}

/** A scope named in a body. */
export interface ScopeInput {
  scope: MemoryScope;
  teamId?: string;
  projectId?: string;
}

export interface AddInput extends ScopeInput {
  text: string;
  kind?: FactKind;
  since?: string;
  replaces?: string;
}

export interface PatchInput {
  text?: string;
  kind?: FactKind;
  since?: string;
  changed?: boolean;
}

/** One of Recently remembered's items (contracts/memory.md, "Routes"). */
export interface RecentItem {
  /** The memory as it is now; null for a suggestion (Ask first), which is in `suggestion`. */
  memory: MemoryView | null;
  suggestion?: SuggestionView;
  savedAt: string;
  where: { chatId: string | null; taskId: string | null; runId: string | null };
  action: 'saved' | 'replaced' | 'suggested';
  /** For `replaced`: the old fact's words, for "was December 15" (contracts/memory.md, "Routes"). */
  replacedText: string | null;
}

/** `GET …/memory/forgotten` items. */
export interface ForgottenItem {
  id: string;
  text: string | null;
  scope: MemoryScope;
  team: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  forgottenAt: string;
  forgottenBy: PersonView | null;
  restoreUntil: string;
}

const NOTE_COLUMNS = `"id", "workspace_id", "chat_id", "task_id", "run_id", "memory_id", "suggestion_id", "action", "scope", "scope_key", "team_id", "project_id", "user_id", "text", "was", "share_to", "hidden", "created_at", "undone_at"`;

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (at: Date, days: number) => new Date(at.getTime() + days * 86_400_000).toISOString();

/** A refusal of a fact's words (contracts/memory.md, "Never stored"): `400 memory_refused`. */
const refused = (reason: 'secret' | 'category' | 'too_long', message: string) => new AppError('memory_refused', message, 400, { reason });

/**
 * Memory over REST (contracts/memory.md, "REST"): the parts the caller can open, Recently
 * remembered, a person's own adds and edits, forgetting with Undo and Restore, Keep, Share, Forget
 * everything, the workspace's file, settings, the chat and task lines, and reindex. Everyone reads
 * through the index's reader function, from their access now. Every change is a signed-in
 * person's.
 */
@Injectable()
export class MemoryService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly index: MemoryIndexService,
    private readonly files: MemoryFilesService,
    private readonly writer: MemoryWriterService,
    private readonly settings: MemorySettingsService,
    private readonly views: MemoryViewsService,
    private readonly suggestionsService: MemorySuggestionsService,
    private readonly backfill: MemoryBackfillService,
    private readonly myFiles: MyFilesService,
    private readonly chatReaders: ChatReadersService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // --- who -------------------------------------------------------------------------------------

  /** The caller as a reader of the workspace: `404` when they aren't a member. */
  async contextOf(actor: Actor, workspaceId: string): Promise<ReaderContext> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    return this.views.context({ id: workspace.id, name: workspace.name, slug: workspace.slug }, actor.userId, role);
  }

  /** Every change is a signed-in person's (contracts/memory.md, "REST"). */
  private signedIn(actor: Actor): void {
    if (actor.apiKey || actor.run) throw forbidden(SIGNED_IN_ONLY);
  }

  private person(actor: Actor): { userId: string; name: string } {
    return { userId: actor.userId, name: displayName(actor) };
  }

  private author(actor: Actor, asOtterflo = false): MemoryAuthor {
    return { userId: actor.userId, name: displayName(actor), agent: asOtterflo ? OTTERFLO_AGENT : null };
  }

  /** Memory off for the workspace (or the server): nothing is listed or changed. */
  private async requireOn(workspaceId: string): Promise<void> {
    if (!(await this.settings.enabled(workspaceId))) throw forbidden('Memory is off in this workspace. An owner or admin can turn it on in Settings › Memory.');
  }

  /** A body's scope, as a target the caller can at least open. A person's own Private is made by their first add. */
  private async targetFor(ctx: ReaderContext, input: ScopeInput, person?: { userId: string; name: string }): Promise<MemoryTarget> {
    const ref: ScopeRef = { scope: input.scope, teamId: input.teamId ?? null, projectId: input.projectId ?? null, userId: input.scope === 'personal' ? ctx.userId : null };
    if (ref.scope === 'team' && !ref.teamId) throw invalid('A team folder memory names its teamId.');
    if (ref.scope === 'project' && !ref.projectId) throw invalid('A project memory names its projectId.');
    if ((ref.scope === 'team' && !isUuid(ref.teamId!)) || (ref.scope === 'project' && !isUuid(ref.projectId!))) throw notFound(ref.scope === 'team' ? 'That team folder was not found.' : 'That project was not found.');
    const target = await this.files.target(ctx.workspaceId, ref, ref.scope === 'personal' ? (person ?? { userId: ctx.userId, name: 'Someone' }) : undefined);
    if (!this.views.canOpenScope(ctx, target.scope, target.teamId, target.userId)) throw notFound(target.scope === 'project' ? 'That project was not found.' : 'That team folder was not found.');
    return target;
  }

  private async targetOfRow(workspaceId: string, row: Pick<MemoryFactRow, 'scope' | 'team_id' | 'project_id' | 'user_id'>): Promise<MemoryTarget> {
    return this.files.target(workspaceId, { scope: row.scope, teamId: row.team_id, projectId: row.project_id, userId: row.user_id });
  }

  /** A fact the caller can open, or `404`. */
  private async factFor(ctx: ReaderContext, memoryId: string): Promise<MemoryFactRow> {
    const row = await this.index.fact(this.views.reader(ctx), memoryId);
    if (!row) throw notFound('That memory was not found.');
    return row;
  }

  private async view(ctx: ReaderContext, memoryId: string): Promise<MemoryView> {
    const row = await this.factFor(ctx, memoryId);
    return (await this.views.memories(ctx, [row]))[0]!;
  }

  /** The words of a person's add or edit, checked: one line, 1 to 280 characters, never a secret. */
  private async checkText(workspaceId: string, text: string): Promise<string> {
    if (!text.trim()) throw invalid('Say what Otterflo should remember.');
    const clean = cleanFactText(text);
    if (!clean) throw refused('too_long', `A memory is one line of at most ${FACT_MAX_CHARS} characters.`);
    // A person's own add: the category backstop never applies (contracts/memory.md, "Never stored").
    if (neverStore(clean, { secrets: await this.index.secretsOf(workspaceId) }) === 'secret') throw refused('secret', NEVER_STORE_MESSAGES.secret);
    return clean;
  }

  /** Whether the caller's own work gave Otterflo this save, in the last 7 days, not undone: they may Undo it. */
  private async fromTheirWork(workspaceId: string, memoryId: string, userId: string): Promise<NoteRow | null> {
    const rows: NoteRow[] = await this.db.query(
      `SELECT ${NOTE_COLUMNS} FROM "memory_notes" WHERE "workspace_id" = $1 AND "memory_id" = $2 AND "user_id" = $3 AND "action" <> 'suggested' AND "undone_at" IS NULL
         AND "created_at" > now() - make_interval(days => $4) ORDER BY "created_at" DESC LIMIT 1`,
      [workspaceId, memoryId, userId, UNDO_DAYS],
    );
    return rows[0] ?? null;
  }

  // --- reads -----------------------------------------------------------------------------------

  /**
   * `GET …/memory`: the memory files the caller can open, the workspace's first, then teamspaces
   * (General first, then by name) each followed by its projects, then the caller's own. A
   * teamspace with no file yet is there, empty, so its section can offer Add.
   */
  async list(actor: Actor, workspaceId: string, query: ListQuery): Promise<{ parts: PartView[] }> {
    const ctx = await this.contextOf(actor, workspaceId);
    if (!(await this.settings.enabled(ctx.workspaceId))) return { parts: [] };
    const reader = this.views.reader(ctx);
    const files = await this.index.files(reader);
    const wanted = (file: Pick<MemoryFileRow, 'scope' | 'team_id' | 'project_id'>) =>
      (!query.scope || file.scope === query.scope) && (!query.teamId || file.team_id === query.teamId) && (!query.projectId || file.project_id === query.projectId);

    const rootName = await this.myFiles.rootName(ctx.workspaceId);
    const empty = (scope: MemoryScope, extra: Partial<MemoryFileRow>): MemoryFileRow => ({
      id: '',
      workspace_id: ctx.workspaceId,
      node_id: null,
      root_id: null,
      scope,
      team_id: null,
      project_id: null,
      user_id: null,
      path: '/MEMORY.md',
      version: 0,
      bytes: 0,
      facts: 0,
      past: 0,
      problem: null,
      ...extra,
    });
    const ordered: MemoryFileRow[] = [];
    ordered.push(files.find((file) => file.scope === 'workspace') ?? empty('workspace', {}));
    for (const team of ctx.teams.values()) {
      if (!this.views.canOpenScope(ctx, 'team', team.id, null)) continue;
      ordered.push(files.find((file) => file.scope === 'team' && file.team_id === team.id) ?? empty('team', { team_id: team.id, root_id: team.rootId, path: `/${team.name}/MEMORY.md` }));
      ordered.push(...files.filter((file) => file.scope === 'project' && file.team_id === team.id).sort((a, b) => a.path.localeCompare(b.path)));
    }
    ordered.push(files.find((file) => file.scope === 'personal' && file.user_id === ctx.userId) ?? empty('personal', { user_id: ctx.userId, root_id: ctx.ownRoot, path: `/${rootName}/MEMORY.md` }));

    const shown = ordered.filter(wanted);
    const ids = shown.map((file) => file.id).filter(Boolean);
    const rows = ids.length ? await this.index.facts(reader, { fileIds: ids, section: query.past ? 'both' : 'current', q: query.q ?? null }) : [];
    const memories = await this.views.memories(ctx, rows);
    const byFile = new Map<string, { facts: MemoryView[]; past: MemoryView[] }>();
    rows.forEach((row, i) => {
      const entry = byFile.get(row.file_id) ?? { facts: [], past: [] };
      (row.section === 'current' ? entry.facts : entry.past).push(memories[i]!);
      byFile.set(row.file_id, entry);
    });
    const parts: PartView[] = [];
    for (const file of shown) {
      const entry = byFile.get(file.id) ?? { facts: [], past: [] };
      parts.push(await this.views.part(ctx, file, entry.facts, entry.past, file.past));
    }
    return { parts };
  }

  /** `GET …/memory/:memoryId`. */
  async get(actor: Actor, workspaceId: string, memoryId: string): Promise<MemoryView> {
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    return this.view(ctx, memoryId);
  }

  /**
   * `GET …/memory/recent`: Otterflo's saves (and, under Ask first, its suggestions still waiting)
   * in files the caller can open, newest first, at most 100. A save the caller kept, or that was
   * forgotten or changed away, leaves the list.
   */
  async recent(actor: Actor, workspaceId: string, days = 7): Promise<{ items: RecentItem[] }> {
    const ctx = await this.contextOf(actor, workspaceId);
    if (!(await this.settings.enabled(ctx.workspaceId))) return { items: [] };
    const span = Math.min(Math.max(Math.floor(days), 1), 30);
    const notes: NoteRow[] = await this.db.query(
      `SELECT ${NOTE_COLUMNS} FROM "memory_notes" WHERE "workspace_id" = $1 AND "undone_at" IS NULL AND "created_at" > now() - make_interval(days => $2)
       ORDER BY "created_at" DESC LIMIT 1000`,
      [ctx.workspaceId, span],
    );
    const seen = (await this.views.placed(ctx, notes)).filter((note) => this.views.seesNote(ctx, note));
    const memoryIds = [...new Set(seen.map((note) => note.memory_id).filter((id): id is string => !!id))];
    const rows = memoryIds.length ? await this.index.facts(this.views.reader(ctx), { memoryIds, section: 'both' }) : [];
    const memories = new Map((await this.views.memories(ctx, rows)).map((memory) => [memory.id, memory]));
    const suggestionRows = await Promise.all(
      [...new Set(seen.filter((note) => note.action === 'suggested' && note.suggestion_id).map((note) => note.suggestion_id!))].map((id) => this.suggestionsService.row(ctx, id)),
    );
    const pending = suggestionRows.filter((row) => row && row.status === 'pending' && row.expires_at > new Date());
    const suggestions = new Map((await this.views.suggestions(ctx, pending as NonNullable<(typeof pending)[number]>[])).map((suggestion) => [suggestion.id, suggestion]));
    const items: RecentItem[] = [];
    const listed = new Set<string>();
    for (const note of seen) {
      const where = { chatId: note.chat_id, taskId: note.task_id, runId: note.run_id };
      const savedAt = new Date(note.created_at).toISOString();
      if (note.action === 'suggested') {
        const suggestion = note.suggestion_id ? suggestions.get(note.suggestion_id) : undefined;
        if (suggestion && !listed.has(suggestion.id)) {
          listed.add(suggestion.id);
          items.push({ memory: null, suggestion, savedAt, where, action: 'suggested', replacedText: suggestion.replacesText });
        }
      } else {
        const memory = note.memory_id ? memories.get(note.memory_id) : undefined;
        if (!memory || memory.section !== 'current' || listed.has(memory.id)) continue;
        // Keep: the person joined confirmedBy, and the row leaves the list for them.
        if (memory.confirmedBy.some((person) => person.userId === ctx.userId)) continue;
        listed.add(memory.id);
        items.push({ memory, savedAt, where, action: note.action === 'replaced' ? 'replaced' : 'saved', replacedText: note.action === 'replaced' ? note.was : null });
      }
      if (items.length >= 100) break;
    }
    return { items };
  }

  // --- a person's own adds and edits ------------------------------------------------------------

  /** `POST …/memory`: a person's add, written at once with them in `confirmedBy` (contracts/memory.md, "A person's own add"). */
  async add(actor: Actor, workspaceId: string, input: AddInput): Promise<MemoryView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const text = await this.checkText(ctx.workspaceId, input.text);
    const target = await this.targetFor(ctx, input, this.person(actor));
    if (!this.views.canEditFile(ctx, target)) {
      throw forbidden(target.scope === 'workspace' ? "Only owners and admins change the workspace's memory. Suggest it instead." : `You can't change ${target.path}.`);
    }
    const replaced = input.replaces ? await this.writer.currentIn(target, input.replaces) : null;
    if (input.replaces && !replaced) throw conflict(`That memory isn't current in ${target.path} any more.`);
    const since = input.since ?? today();
    const id = newMemoryId();
    const edits: MemoryEdit[] = [
      ...(replaced ? [{ op: 'toPast' as const, id: replaced.memory_id, until: since }] : []),
      { op: 'add', fact: { id, text, since, source: `person:${ctx.userId}`, confirmedBy: [userRef(ctx.userId)], kind: input.kind ?? 'fact', replaces: replaced?.memory_id ?? null } },
    ];
    await this.files.write(target, edits, this.author(actor));
    return this.view(ctx, id);
  }

  /**
   * `PATCH …/memory/:memoryId`: without `changed`, the words corrected in place (same id, same
   * `since`); with `changed: true`, the old fact moves to Past (until today) and a new one takes
   * its place. Either way the caller joins `confirmedBy`.
   */
  async patch(actor: Actor, workspaceId: string, memoryId: string, input: PatchInput): Promise<MemoryView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const row = await this.factFor(ctx, memoryId);
    if (!this.views.canEditFile(ctx, row)) throw forbidden(`You can't change ${row.path}.`);
    const text = input.text === undefined ? row.text : await this.checkText(ctx.workspaceId, input.text);
    const target = await this.targetOfRow(ctx.workspaceId, row);
    if (input.changed) {
      if (row.section !== 'current') throw conflict('Only a current fact can change: restore it first.');
      const id = newMemoryId();
      const until = input.since ?? today();
      await this.files.write(
        target,
        [
          { op: 'toPast', id: row.memory_id, until },
          {
            op: 'add',
            fact: {
              id,
              text,
              since: until,
              source: `person:${ctx.userId}`,
              confirmedBy: [userRef(ctx.userId)],
              kind: input.kind ?? (isFactKind(row.kind) ? row.kind : 'fact'),
              replaces: row.memory_id,
              ...(row.scope === 'personal' ? { shareTo: row.share_to, hidden: row.hidden } : {}),
            },
          },
        ],
        this.author(actor),
      );
      return this.view(ctx, id);
    }
    const written = await this.files.write(
      target,
      (_state, facts) => {
        const fact = facts.find((candidate) => candidate.id === row.memory_id);
        if (!fact) return [];
        return [{ op: 'edit', id: fact.id, text: input.text === undefined ? undefined : text, kind: input.kind, since: input.since, addConfirmedBy: userRef(ctx.userId) }];
      },
      this.author(actor),
    );
    if (!written.changed && !parseMemoryFile(written.text).facts.some((fact) => fact.id === row.memory_id)) throw notFound(`That memory isn't in ${row.path} any more.`);
    return this.viewAfterEdit(ctx, row, text);
  }

  /** The memory after an in-place edit: its id stays, unless the line had none yet (it is adopted with one). */
  private async viewAfterEdit(ctx: ReaderContext, row: MemoryFactRow, text: string): Promise<MemoryView> {
    const again = await this.index.fact(this.views.reader(ctx), row.memory_id);
    if (again) return (await this.views.memories(ctx, [again]))[0]!;
    const file = await this.index.fileOf(ctx.workspaceId, { scope: row.scope, teamId: row.team_id, projectId: row.project_id, userId: row.user_id });
    const found = file ? (await this.index.factsOfFile(file.id)).find((candidate) => candidate.text === text && candidate.section === row.section) : null;
    if (!found) throw notFound('That memory was not found.');
    return (await this.views.memories(ctx, [found]))[0]!;
  }

  /** `POST …/memory/:memoryId/keep`: the caller joins `confirmedBy` (Recently remembered's Keep). */
  async keep(actor: Actor, workspaceId: string, memoryId: string): Promise<MemoryView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const row = await this.factFor(ctx, memoryId);
    if (!this.views.canEditFile(ctx, row)) throw forbidden(`You can't change ${row.path}.`);
    const target = await this.targetOfRow(ctx.workspaceId, row);
    await this.files.write(target, (_state, facts) => (facts.some((fact) => fact.id === row.memory_id) ? [{ op: 'edit', id: row.memory_id, addConfirmedBy: userRef(ctx.userId) }] : []), this.author(actor));
    // A line whose comment already named them (typed by someone else, so not counted: the index
    // trusts only confirmations it saw made) leaves the file as it was: their Keep counts now.
    await this.db.query(
      `UPDATE "memory_facts" f SET "confirmed_by" = array_append(f."confirmed_by", $3)
        FROM "memory_files" mf WHERE mf."id" = f."file_id" AND mf."workspace_id" = $1 AND f."memory_id" = $2 AND NOT ($3 = ANY(f."confirmed_by"))
          AND f."file_id" = $4`,
      [ctx.workspaceId, row.memory_id, userRef(ctx.userId), row.file_id],
    );
    return this.viewAfterEdit(ctx, row, row.text);
  }

  // --- forgetting ------------------------------------------------------------------------------

  /**
   * `POST …/memory/:memoryId/forget` (and every Undo): the line out of its file and every read, a
   * tombstone with its fingerprint (never its words) so Otterflo doesn't learn it again, its notes
   * marked undone. Who can edit the file may; so may, for 7 days, the person whose work one of
   * Otterflo's saves came from, which is written as "Otterflo for <them>". An Undo of a save that
   * replaced a fact brings that fact back from Past.
   */
  async forget(actor: Actor, workspaceId: string, memoryId: string): Promise<{ id: string; forgottenAt: string; restoreUntil: string }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    const row = await this.factFor(ctx, memoryId);
    const canEdit = this.views.canEditFile(ctx, row);
    const save = await this.fromTheirWork(ctx.workspaceId, row.memory_id, ctx.userId);
    if (!canEdit && !save) throw forbidden(`You can't change ${row.path}.`);
    const target = await this.targetOfRow(ctx.workspaceId, row);
    // The save it undoes replaced a fact still in Past: that fact comes back.
    const anySave = save ?? (await this.latestSave(ctx.workspaceId, row.memory_id));
    const bringBack = anySave?.action === 'replaced' && row.replaces ? row.replaces : null;
    let before = { version: 0, nodeId: null as string | null, section: row.section };
    await this.files.write(
      target,
      (state, facts) => {
        const fact = facts.find((candidate) => candidate.id === row.memory_id);
        if (!fact) return [];
        before = { version: state.version, nodeId: state.nodeId, section: fact.section };
        const edits: MemoryEdit[] = [{ op: 'remove', id: fact.id }];
        if (bringBack && facts.some((candidate) => candidate.id === bringBack && candidate.section === 'past')) edits.push({ op: 'toCurrent', id: bringBack });
        return edits;
      },
      this.author(actor, !canEdit),
    );
    const forgottenAt = new Date();
    await this.tombstone(ctx, target, [{ memoryId: row.memory_id, text: row.text, section: before.section }], before.version, before.nodeId);
    await this.db.query(`UPDATE "memory_notes" SET "undone_at" = now(), "undone_by" = $3, "text" = NULL, "was" = NULL WHERE "workspace_id" = $1 AND "memory_id" = $2 AND "undone_at" IS NULL`, [
      ctx.workspaceId,
      row.memory_id,
      ctx.userId,
    ]);
    return { id: row.memory_id, forgottenAt: forgottenAt.toISOString(), restoreUntil: plusDays(forgottenAt, RESTORE_DAYS) };
  }

  /** The newest note of one of Otterflo's saves of a memory. */
  private async latestSave(workspaceId: string, memoryId: string): Promise<NoteRow | null> {
    const rows: NoteRow[] = await this.db.query(
      `SELECT ${NOTE_COLUMNS} FROM "memory_notes" WHERE "workspace_id" = $1 AND "memory_id" = $2 AND "action" <> 'suggested' AND "undone_at" IS NULL ORDER BY "created_at" DESC LIMIT 1`,
      [workspaceId, memoryId],
    );
    return rows[0] ?? null;
  }

  private async tombstone(ctx: ReaderContext, target: MemoryTarget, facts: Array<{ memoryId: string; text: string; section: 'current' | 'past' }>, versionBefore: number, nodeId: string | null): Promise<void> {
    if (!facts.length) return;
    await this.db.query(
      `INSERT INTO "memory_forgotten" ("workspace_id", "scope_key", "node_id", "user_id", "memory_id", "fingerprint", "section", "version_before", "forgotten_by")
       SELECT $1, $2, $3, $4, f."memory_id", f."fingerprint", f."section", $5, $6 FROM jsonb_to_recordset($7::jsonb) AS f("memory_id" text, "fingerprint" text, "section" text)`,
      [
        ctx.workspaceId,
        scopeKey(target),
        nodeId,
        target.scope === 'personal' ? target.userId : null,
        versionBefore,
        ctx.userId,
        JSON.stringify(facts.map((fact) => ({ memory_id: fact.memoryId, fingerprint: this.index.fingerprint(fact.text), section: fact.section }))),
      ],
    );
  }

  /**
   * `POST …/memory/:memoryId/restore`: a fact forgotten in the last 30 days comes back where it
   * was (its exact line, from the file's version before); a Past fact becomes current again, and
   * the one that replaced it moves to Past.
   */
  async restore(actor: Actor, workspaceId: string, memoryId: string): Promise<MemoryView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const stones: Array<{ id: string; scope_key: string; node_id: string | null; user_id: string | null; section: 'current' | 'past'; version_before: number; forgotten_by: string | null; forgotten_at: Date }> =
      await this.db.query(
        `SELECT "id", "scope_key", "node_id", "user_id", "section", "version_before", "forgotten_by", "forgotten_at" FROM "memory_forgotten"
         WHERE "workspace_id" = $1 AND "memory_id" = $2 AND "restored_at" IS NULL AND "forgotten_at" > now() - make_interval(days => $3) ORDER BY "forgotten_at" DESC LIMIT 1`,
        [ctx.workspaceId, memoryId, RESTORE_DAYS],
      );
    const stone = stones[0];
    if (stone) {
      const ref = this.scopeOfKey(stone.scope_key, stone.user_id);
      if (!ref) throw notFound('That memory was not found.');
      const target = await this.files.target(ctx.workspaceId, ref);
      const canEdit = this.views.canEditFile(ctx, target);
      const theirUndo = stone.forgotten_by === ctx.userId && within(stone.forgotten_at, UNDO_DAYS);
      if (!this.views.canOpenScope(ctx, target.scope, target.teamId, target.userId)) throw notFound('That memory was not found.');
      if (!canEdit && !theirUndo) throw forbidden(`You can't change ${target.path}.`);
      const old = await this.files.readVersion(target, stone.node_id, stone.version_before);
      const found = old === null ? null : factLine(old, memoryId);
      if (!found) throw notFound("That memory's version of the file isn't there any more. Look in the file's history.");
      const meta = parseMemoryFile(found.line).facts[0];
      const replaces = meta?.meta.replaces ?? null;
      await this.files.write(
        target,
        (_state, facts) => {
          if (facts.some((fact) => fact.id === memoryId)) return [];
          const edits: MemoryEdit[] = [{ op: 'insertLine', line: found.line, section: found.section }];
          if (found.section === 'current' && replaces && facts.some((fact) => fact.id === replaces && fact.section === 'current')) edits.push({ op: 'toPast', id: replaces, until: meta?.meta.since ?? today() });
          return edits;
        },
        this.author(actor, !canEdit),
      );
      await this.db.query(`UPDATE "memory_forgotten" SET "restored_at" = now() WHERE "id" = $1`, [stone.id]);
      const text = meta?.text ?? null;
      await this.db.query(`UPDATE "memory_notes" SET "undone_at" = NULL, "undone_by" = NULL, "text" = COALESCE($3, "text") WHERE "workspace_id" = $1 AND "memory_id" = $2`, [
        ctx.workspaceId,
        memoryId,
        text,
      ]);
      const again = await this.index.fact(this.views.reader(ctx), memoryId);
      if (again) return (await this.views.memories(ctx, [again]))[0]!;
      const file = await this.index.fileOf(ctx.workspaceId, target);
      const byText = file && text ? (await this.index.factsOfFile(file.id)).find((row) => row.text === text) : null;
      if (!byText) throw notFound('That memory was not found.');
      return (await this.views.memories(ctx, [byText]))[0]!;
    }
    const row = await this.factFor(ctx, memoryId);
    if (row.section !== 'past') throw conflict('That memory is current already.');
    if (!this.views.canEditFile(ctx, row)) throw forbidden(`You can't change ${row.path}.`);
    const target = await this.targetOfRow(ctx.workspaceId, row);
    await this.files.write(
      target,
      (_state, facts) => {
        if (!facts.some((fact) => fact.id === row.memory_id && fact.section === 'past')) return [];
        const replacing = facts.filter((fact) => fact.section === 'current' && fact.meta.replaces === row.memory_id);
        return [{ op: 'toCurrent', id: row.memory_id }, ...replacing.map((fact) => ({ op: 'toPast' as const, id: fact.id, until: today() }))];
      },
      this.author(actor),
    );
    return this.viewAfterEdit(ctx, { ...row, section: 'current' }, row.text);
  }

  /** A scope from a tables' key. */
  private scopeOfKey(key: string, userId: string | null): ScopeRef | null {
    if (key === 'workspace') return { scope: 'workspace', teamId: null, projectId: null, userId: null };
    const [kind, id] = key.split(':');
    if (!id) return null;
    if (kind === 'team') return { scope: 'team', teamId: id, projectId: null, userId: null };
    if (kind === 'project') return { scope: 'project', teamId: null, projectId: id, userId: null };
    if (kind === 'personal') return { scope: 'personal', teamId: null, projectId: null, userId: userId ?? id };
    return null;
  }

  /** `GET …/memory/forgotten`: forgotten in the last 30 days, in files the caller can edit; the words read from the file's version before. */
  async forgotten(actor: Actor, workspaceId: string, query: { scope?: MemoryScope; teamId?: string; projectId?: string }): Promise<{ items: ForgottenItem[] }> {
    const ctx = await this.contextOf(actor, workspaceId);
    const rows: Array<{ memory_id: string; scope_key: string; node_id: string | null; user_id: string | null; version_before: number; forgotten_by: string | null; forgotten_at: Date }> =
      await this.db.query(
        `SELECT DISTINCT ON ("memory_id") "memory_id", "scope_key", "node_id", "user_id", "version_before", "forgotten_by", "forgotten_at" FROM "memory_forgotten"
         WHERE "workspace_id" = $1 AND "restored_at" IS NULL AND "forgotten_at" > now() - make_interval(days => $2) ORDER BY "memory_id", "forgotten_at" DESC`,
        [ctx.workspaceId, RESTORE_DAYS],
      );
    const items: ForgottenItem[] = [];
    const versions = new Map<string, string | null>();
    for (const row of rows.sort((a, b) => b.forgotten_at.getTime() - a.forgotten_at.getTime()).slice(0, 200)) {
      const ref = this.scopeOfKey(row.scope_key, row.user_id);
      if (!ref) continue;
      if (query.scope && ref.scope !== query.scope) continue;
      if (query.teamId && ref.teamId !== query.teamId) continue;
      if (query.projectId && ref.projectId !== query.projectId) continue;
      let target: MemoryTarget;
      try {
        target = await this.files.target(ctx.workspaceId, ref);
      } catch {
        continue;
      }
      if (!this.views.canEditFile(ctx, target)) continue;
      const key = `${row.node_id ?? 'workspace'}@${row.version_before}`;
      if (!versions.has(key)) versions.set(key, await this.files.readVersion(target, row.node_id, row.version_before).catch(() => null));
      const old = versions.get(key);
      const line = old ? factLine(old, row.memory_id) : null;
      const text = line ? (parseMemoryFile(line.line).facts[0]?.text ?? null) : null;
      const project = target.projectId ? { id: target.projectId, name: target.name } : null;
      items.push({
        id: row.memory_id,
        text,
        scope: target.scope,
        team: this.views.teamOf(ctx, target.teamId),
        project,
        forgottenAt: row.forgotten_at.toISOString(),
        forgottenBy: await this.views.person(row.forgotten_by),
        restoreUntil: plusDays(row.forgotten_at, RESTORE_DAYS),
      });
      if (items.length >= 100) break;
    }
    return { items };
  }

  /**
   * `POST …/memory/forget-all`: owners and admins for the workspace, a teamspace or a project, each
   * person for their own. `count` must be the current and Past facts the caller saw in the
   * confirmation. One new version with no facts, notes kept; every fact gets its tombstone.
   */
  async forgetAll(actor: Actor, workspaceId: string, input: ScopeInput & { count: number }): Promise<{ forgotten: number }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    const target = await this.targetFor(ctx, input, this.person(actor));
    if (target.scope !== 'personal' && ctx.role === 'member') throw forbidden('Only owners and admins forget everything Otterflo remembers for a shared place.');
    const file = await this.index.fileOf(ctx.workspaceId, target);
    const rows = file ? await this.index.factsOfFile(file.id) : [];
    if (rows.length !== input.count) throw conflict(`Something changed since you looked: there are ${rows.length} memories now. Look again, then confirm.`, { count: rows.length });
    if (!rows.length) return { forgotten: 0 };
    let before = { version: 0, nodeId: null as string | null };
    await this.files.write(
      target,
      (state, facts) => {
        before = { version: state.version, nodeId: state.nodeId };
        return facts.length ? [{ op: 'removeAllFacts' }] : [];
      },
      this.author(actor),
      { allowFull: true, reason: 'Forgot everything.' },
    );
    await this.tombstone(
      ctx,
      target,
      rows.map((row) => ({ memoryId: row.memory_id, text: row.text, section: row.section })),
      before.version,
      before.nodeId,
    );
    await this.db.query(`UPDATE "memory_notes" SET "undone_at" = now(), "undone_by" = $3, "text" = NULL, "was" = NULL WHERE "workspace_id" = $1 AND "memory_id" = ANY($2::text[]) AND "undone_at" IS NULL`, [
      ctx.workspaceId,
      rows.map((row) => row.memory_id),
      ctx.userId,
    ]);
    return { forgotten: rows.length };
  }

  // --- share -----------------------------------------------------------------------------------

  /**
   * `POST …/memory/:memoryId/share`: a personal memory's person shares it, by default to its
   * `shareTo`. Where they can edit the target, it is added at once (their Share is a person's
   * Add); otherwise it becomes a suggestion from them. The personal line goes either way. A hidden
   * memory can't be shared.
   */
  async share(actor: Actor, workspaceId: string, memoryId: string, input: Partial<ScopeInput>): Promise<{ status: 'added'; memory: MemoryView } | { status: 'suggested'; suggestion: SuggestionView }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const row = await this.factFor(ctx, memoryId);
    if (row.scope !== 'personal' || row.user_id !== ctx.userId) throw forbidden('Only your own memories are shared, by you.');
    if (row.section !== 'current') throw conflict('Only a current memory is shared.');
    if (row.hidden) throw invalid('This came from something only you can see, so it stays yours. Add it to the team folder in your own words if you want to.');
    // A personal file is its person's to type in by hand: its words go through the same checks as an
    // add before they reach a shared file (the never-store list, the length; security review 2026-12-08).
    const text = await this.checkText(ctx.workspaceId, row.text);
    let scope = input.scope ?? null;
    let teamId = input.teamId ?? null;
    let projectId = input.projectId ?? null;
    if (!scope) {
      const share = parseShareTo(row.share_to);
      if (!share) throw invalid('Say where to share it: scope, and teamId or projectId.');
      scope = share.scope;
      if (share.scope === 'team') teamId = share.id;
      if (share.scope === 'project') projectId = share.id;
    }
    if (scope === 'personal') throw invalid('It is yours already: share it with the workspace, a team folder or a project.');
    const target = await this.targetFor(ctx, { scope, teamId: teamId ?? undefined, projectId: projectId ?? undefined });
    const personalTarget = await this.targetOfRow(ctx.workspaceId, row);
    const source = row.source ? sourceText({ type: row.source.type, id: row.source.id, sub: row.source.sub ?? null }) : `person:${ctx.userId}`;
    const kind: FactKind = isFactKind(row.kind) ? row.kind : 'fact';
    const dropPersonal = () =>
      this.files.write(personalTarget, (_state, facts) => (facts.some((fact) => fact.id === row.memory_id) ? [{ op: 'remove', id: row.memory_id }] : []), this.author(actor));
    if (this.views.canEditFile(ctx, target)) {
      const known = await this.writer.sameAs(target, text);
      const id = known?.memory_id ?? newMemoryId();
      if (!known) {
        await this.files.write(target, [{ op: 'add', fact: { id, text, since: row.since, source, confirmedBy: [userRef(ctx.userId)], kind } }], this.author(actor));
      }
      await dropPersonal();
      return { status: 'added', memory: await this.view(ctx, id) };
    }
    const suggestionId = await this.writer.suggest(
      target,
      { text, kind, since: row.since, replaces: null },
      { workspaceId: ctx.workspaceId, person: this.person(actor), agent: null, source, from: 'share' },
    );
    await dropPersonal();
    const suggestion = await this.suggestionsService.row(ctx, suggestionId);
    return { status: 'suggested', suggestion: (await this.views.suggestions(ctx, [suggestion!]))[0]! };
  }

  // --- suggestions -------------------------------------------------------------------------------

  async suggestions(actor: Actor, workspaceId: string, status: SuggestionView['status'] | null): Promise<SuggestionView[]> {
    const ctx = await this.contextOf(actor, workspaceId);
    return this.suggestionsService.list(ctx, status);
  }

  async inbox(actor: Actor, workspaceId: string): Promise<SuggestionView[]> {
    const ctx = await this.contextOf(actor, workspaceId);
    if (!(await this.settings.enabled(ctx.workspaceId))) return [];
    return this.suggestionsService.inbox(ctx);
  }

  async suggest(actor: Actor, workspaceId: string, input: ScopeInput & { text: string; replaces?: string; reason?: string }): Promise<SuggestionView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const text = await this.checkText(ctx.workspaceId, input.text);
    if (input.scope === 'personal') throw invalid('Your own memories never ask: add it yourself.');
    const target = await this.targetFor(ctx, input);
    return this.suggestionsService.create(ctx, this.person(actor), target, { text, replaces: input.replaces ?? null, reason: input.reason ?? null });
  }

  async addSuggestion(actor: Actor, workspaceId: string, suggestionId: string, input: { text?: string; kind?: FactKind; since?: string }): Promise<MemoryView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.requireOn(ctx.workspaceId);
    const text = input.text === undefined ? undefined : await this.checkText(ctx.workspaceId, input.text);
    const id = await this.suggestionsService.add(ctx, this.person(actor), suggestionId, { ...input, text });
    return this.view(ctx, id);
  }

  async dismissSuggestion(actor: Actor, workspaceId: string, suggestionId: string): Promise<{ id: string; status: 'dismissed' }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    await this.suggestionsService.dismiss(ctx, this.person(actor), suggestionId);
    return { id: suggestionId, status: 'dismissed' };
  }

  // --- settings ----------------------------------------------------------------------------------

  /** Whether a model can learn here: the workspace's fast model resolves (a missing one is `no_model`). */
  private async hasModel(workspaceId: string, userId: string): Promise<boolean> {
    try {
      const { AnswerModelsService } = await import('../../search-answers/services/answer-models.service.js');
      const models = this.moduleRef.get(AnswerModelsService, { strict: false });
      await models.resolve(workspaceId, userId);
      return true;
    } catch (error) {
      if (error instanceof AppError) return error.code !== 'no_model';
      return false;
    }
  }

  async getSettings(actor: Actor, workspaceId: string): Promise<MemorySettingsView> {
    const ctx = await this.contextOf(actor, workspaceId);
    return this.settings.view(ctx.workspaceId, ctx.userId, await this.hasModel(ctx.workspaceId, ctx.userId));
  }

  /** `PATCH …/memory/settings`: owners and admins change the workspace's and teamspaces'; each person their own. */
  async patchSettings(actor: Actor, workspaceId: string, patch: MemorySettingsPatch): Promise<MemorySettingsView> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    const shared = patch.enabled !== undefined || patch.learn !== undefined || patch.workspaceMode !== undefined || (patch.teams?.length ?? 0) > 0;
    if (shared && ctx.role === 'member') throw forbidden("Only owners and admins change the workspace's memory settings. Learn about me is yours to change.");
    for (const team of patch.teams ?? []) if (!ctx.teams.has(team.teamId)) throw notFound('That team folder was not found.');
    await this.settings.apply(ctx.workspaceId, ctx.userId, patch);
    return this.getSettings(actor, workspaceId);
  }

  // --- the workspace's file ----------------------------------------------------------------------

  async workspaceFile(actor: Actor, workspaceId: string): Promise<{ content: string; version: number; updatedAt: string | null; updatedBy: WorkspaceMemoryVersion['createdBy'] | null }> {
    const ctx = await this.contextOf(actor, workspaceId);
    return this.files.workspaceCurrent(ctx.workspaceId);
  }

  async putWorkspaceFile(actor: Actor, workspaceId: string, input: { content: string; baseVersion: number }): Promise<{ content: string; version: number; updatedAt: string | null; updatedBy: WorkspaceMemoryVersion['createdBy'] | null }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    if (ctx.role === 'member') throw forbidden("Only owners and admins change the workspace's memory. Suggest a change instead.");
    await this.requireOn(ctx.workspaceId);
    const current = parseMemoryFile(input.content).facts.filter((fact) => fact.section === 'current').length;
    if (current > MAX_CURRENT_WORKSPACE) throw invalid(`The workspace's memory holds at most ${MAX_CURRENT_WORKSPACE} current facts. Move some to Past or forget them.`, { limit: limitsOf('workspace') });
    await this.files.putWorkspace(ctx.workspaceId, input.content, input.baseVersion, this.author(actor));
    return this.files.workspaceCurrent(ctx.workspaceId);
  }

  async workspaceVersions(actor: Actor, workspaceId: string, limit = 20): Promise<WorkspaceMemoryVersion[]> {
    const ctx = await this.contextOf(actor, workspaceId);
    return this.files.workspaceVersions(ctx.workspaceId, limit);
  }

  async restoreWorkspaceVersion(actor: Actor, workspaceId: string, version: number): Promise<{ content: string; version: number; updatedAt: string | null; updatedBy: WorkspaceMemoryVersion['createdBy'] | null }> {
    this.signedIn(actor);
    const ctx = await this.contextOf(actor, workspaceId);
    if (ctx.role === 'member') throw forbidden("Only owners and admins change the workspace's memory.");
    const old = await this.files.workspaceVersion(ctx.workspaceId, version);
    if (!old) throw notFound(`What Otterflo remembers has no version ${version}.`);
    const current = await this.files.workspaceCurrent(ctx.workspaceId);
    try {
      await this.files.saveWorkspace(ctx.workspaceId, old.content, current.version, this.author(actor), `Restored version ${version}.`, version);
    } catch (error) {
      if (error instanceof StaleStore) throw conflict('What Otterflo remembers changed just now. Try again.', { version: error.current });
      throw error;
    }
    return this.files.workspaceCurrent(ctx.workspaceId);
  }

  // --- notes and reindex -------------------------------------------------------------------------

  /** `GET /v1/chats/:chatId/memory-notes`: the chat's readers, each seeing only the notes they may. */
  async chatNotes(actor: Actor, chatId: string, since?: string): Promise<MemoryNoteView[]> {
    const found = await this.chatReaders.find(chatId, actor.userId);
    if (!found || !found.access) throw notFound('Chat not found.');
    if (actor.apiKey && actor.apiKey.workspaceId !== found.chat.workspaceId) throw notFound('Chat not found.');
    const ctx = await this.contextOf(actor, found.chat.workspaceId);
    const rows: NoteRow[] = await this.db.query(
      `SELECT ${NOTE_COLUMNS} FROM "memory_notes" WHERE "chat_id" = $1 AND ($2::timestamptz IS NULL OR "created_at" > $2::timestamptz) ORDER BY "created_at", "id" LIMIT 500`,
      [found.chat.id, since ?? null],
    );
    return this.views.notes(ctx, rows);
  }

  /** `GET /v1/tasks/:taskId/memory-notes`: who can see the task (its team folder), each seeing only the notes they may. */
  async taskNotes(actor: Actor, taskId: string, workspaceId: string | undefined, since?: string): Promise<MemoryNoteView[]> {
    const ws = workspaceId ?? actor.apiKey?.workspaceId ?? actor.activeWorkspaceId ?? (await this.onlyWorkspace(actor.userId));
    const ctx = await this.contextOf(actor, ws);
    const tasks: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "task_ids" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ctx.workspaceId, taskId]);
    if (!tasks[0] || !this.views.canOpenRoot(ctx, tasks[0].root_id)) throw notFound('Task not found.');
    const rows: NoteRow[] = await this.db.query(
      `SELECT ${NOTE_COLUMNS} FROM "memory_notes" WHERE "workspace_id" = $1 AND "task_id" = $2 AND ($3::timestamptz IS NULL OR "created_at" > $3::timestamptz) ORDER BY "created_at", "id" LIMIT 500`,
      [ctx.workspaceId, taskId, since ?? null],
    );
    return this.views.notes(ctx, rows);
  }

  /** The one workspace a person is in, for routes without one: `400` when they are in more than one. */
  private async onlyWorkspace(userId: string): Promise<string> {
    const rows: Array<{ workspace_id: string }> = await this.db.query(`SELECT "workspace_id" FROM "workspace_members" WHERE "user_id" = $1 LIMIT 2`, [userId]);
    if (rows.length !== 1) throw invalid('Name the workspace: workspaceId.');
    return rows[0]!.workspace_id;
  }

  /** `POST …/memory/reindex`: owners and admins; read in the background. */
  async reindex(actor: Actor, workspaceId: string): Promise<{ status: 'started' }> {
    const ctx = await this.contextOf(actor, workspaceId);
    if (ctx.role === 'member') throw forbidden("Only owners and admins reindex the workspace's memory.");
    await this.backfill.reindex(ctx.workspaceId);
    return { status: 'started' };
  }

  /** Whether a value is a scope. */
  static isScope(value: unknown): value is MemoryScope {
    return value === 'workspace' || value === 'team' || value === 'project' || value === 'personal';
  }

  /** A memory id from a route: `m_` or `h_` ids only. */
  static isMemoryIdParam(value: string): boolean {
    return /^[mh]_[0-9a-z]{10}$/.test(value) && !isUuid(value);
  }
}
