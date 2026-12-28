import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { newMemoryId } from '../lib/memory-ids.js';
import { NEVER_STORE_MESSAGES, neverStore } from '../lib/never-store.js';
import { FACT_MAX_CHARS, type FactKind, isFactKind } from '../lib/memory-limits.js';
import { scopeKey, userRef } from '../lib/memory-scope.js';
import type { SuggestionView } from '../lib/memory-views.js';
import { MemoryFilesService, type MemoryTarget } from './memory-files.service.js';
import { MemoryIndexService } from './memory-index.service.js';
import { type ReaderContext, type SuggestionRow, MemoryViewsService } from './memory-views.service.js';
import { cleanFactText, MemoryWriterService } from './memory-writer.service.js';

/** The rows an UPDATE … RETURNING gave, whichever way the driver answers (`[rows, count]` or the rows). */
const returned = (result: unknown): unknown[] => (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number' ? result[0] : Array.isArray(result) ? result : []);

const COLUMNS = `"id", "workspace_id", "scope", "team_id", "project_id", "scope_key", "text", "fact_kind", "since"::text AS "since", "replaces", "source", "asker_id", "asker_agent",
  "run_id", "chat_id", "task_id", "from", "status", "decided_by", "memory_id", "fingerprint", "reason", "created_at", "expires_at", "handled_at"`;

/**
 * Ask first's suggestions (contracts/memory.md, "Ask first: suggestions"): listed for whoever can
 * edit their file and for who asked, answered once (first answer wins: `pending`, `deciding` while
 * the Add is written, then `added`), Not now keeping the fact's fingerprint for 90 days, and a
 * member's own Suggest where they can't add. Expired ones are marked as they are read.
 */
@Injectable()
export class MemorySuggestionsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly files: MemoryFilesService,
    private readonly index: MemoryIndexService,
    private readonly writer: MemoryWriterService,
    private readonly views: MemoryViewsService,
  ) {}

  /** Pending suggestions past their 14 days are expired. */
  async expire(workspaceId: string): Promise<void> {
    await this.db.query(`UPDATE "memory_suggestions" SET "status" = 'expired', "handled_at" = now() WHERE "workspace_id" = $1 AND "status" = 'pending' AND "expires_at" <= now()`, [workspaceId]);
  }

  async row(ctx: ReaderContext, suggestionId: string): Promise<SuggestionRow | null> {
    if (!isUuid(suggestionId)) return null;
    const rows: SuggestionRow[] = await this.db.query(`SELECT ${COLUMNS} FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "id" = $2`, [ctx.workspaceId, suggestionId]);
    return (await this.views.placed(ctx, rows))[0] ?? null;
  }

  /** Those the caller may answer, and those they asked (`GET …/memory/suggestions`). */
  async list(ctx: ReaderContext, status: SuggestionView['status'] | null): Promise<SuggestionView[]> {
    await this.expire(ctx.workspaceId);
    const rows: SuggestionRow[] = await this.db.query(
      `SELECT ${COLUMNS} FROM "memory_suggestions" WHERE "workspace_id" = $1 AND ($2::text IS NULL OR "status" = $2) ORDER BY "created_at" DESC LIMIT 500`,
      [ctx.workspaceId, status],
    );
    const mine = (await this.views.placed(ctx, rows)).filter((row) => row.asker_id === ctx.userId || this.views.canEditFile(ctx, { scope: row.scope, team_id: row.team_id }));
    return this.views.suggestions(ctx, mine.slice(0, 200));
  }

  /** The Inbox's `memory_suggestion` rows: pending, for the caller to answer. */
  async inbox(ctx: ReaderContext): Promise<SuggestionView[]> {
    await this.expire(ctx.workspaceId);
    const rows: SuggestionRow[] = await this.db.query(`SELECT ${COLUMNS} FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "status" = 'pending' ORDER BY "created_at" DESC LIMIT 500`, [
      ctx.workspaceId,
    ]);
    return this.views.suggestions(
      ctx,
      (await this.views.placed(ctx, rows)).filter((row) => this.views.canEditFile(ctx, { scope: row.scope, team_id: row.team_id })).slice(0, 200),
    );
  }

  /** A person's own Suggest, where they can't add it themselves (a member and the workspace's file). */
  async create(ctx: ReaderContext, person: { userId: string; name: string }, target: MemoryTarget, input: { text: string; kind?: FactKind | null; replaces?: string | null; reason?: string | null }): Promise<SuggestionView> {
    if (target.scope === 'personal') throw invalid('Your own memories never ask: add it yourself.');
    if (this.views.canEditFile(ctx, target)) throw invalid('You can add this yourself: add it instead of suggesting it.');
    if (!this.views.canOpenScope(ctx, target.scope, target.teamId, null)) throw forbidden(`You can't open ${target.path}.`);
    const replaces = input.replaces ? await this.writer.currentIn(target, input.replaces) : null;
    if (input.replaces && !replaces) throw conflict(`That memory isn't current in ${target.path} any more.`);
    const id = await this.writer.suggest(
      target,
      { text: input.text, kind: isFactKind(input.kind) ? input.kind : 'fact', since: new Date().toISOString().slice(0, 10), replaces: replaces?.memory_id ?? null },
      { workspaceId: ctx.workspaceId, person, agent: null, source: `person:${person.userId}`, reason: input.reason ?? null, from: 'person' },
    );
    const row = await this.row(ctx, id);
    return (await this.views.suggestions(ctx, [row!]))[0]!;
  }

  /**
   * Add (contracts/memory.md, "Ask first: suggestions"): the fact written to its file as the
   * person who added it, `confirmedBy` them, with the suggestion's source; `text` edits it first.
   * The first answer wins; a fact it replaces that changed or went since answers 409 and the
   * suggestion stays.
   */
  async add(ctx: ReaderContext, person: { userId: string; name: string }, suggestionId: string, input: { text?: string; kind?: FactKind; since?: string }): Promise<string> {
    await this.expire(ctx.workspaceId);
    const row = await this.row(ctx, suggestionId);
    if (!row) throw notFound('That suggestion was not found.');
    if (!this.views.canEditFile(ctx, { scope: row.scope, team_id: row.team_id })) throw forbidden(`Only people who can change ${row.scope === 'workspace' ? "the workspace's memory" : 'that memory'} answer this.`);
    const claimed = returned(await this.db.query(`UPDATE "memory_suggestions" SET "status" = 'deciding' WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`, [row.id]));
    if (!claimed.length) throw conflict(row.status === 'expired' ? 'This suggestion expired.' : 'Someone answered this suggestion already.');
    try {
      const target = await this.files.target(ctx.workspaceId, { scope: row.scope, teamId: row.team_id, projectId: row.project_id, userId: null });
      const replaced = row.replaces ? await this.writer.currentIn(target, row.replaces) : null;
      if (row.replaces && !replaced) throw conflict(`${target.name}'s memory changed since this was suggested: the fact it replaces isn't current any more. Add it as a new fact, or dismiss it.`);
      // The words go through an add's checks, whoever typed them (a Share from before they did included).
      const text = cleanFactText(input.text?.trim() || row.text);
      if (!text) throw new AppError('memory_refused', `A memory is one line of at most ${FACT_MAX_CHARS} characters.`, 400, { reason: 'too_long' });
      if (neverStore(text, { secrets: await this.index.secretsOf(ctx.workspaceId) }) === 'secret') {
        throw new AppError('memory_refused', NEVER_STORE_MESSAGES.secret, 400, { reason: 'secret' });
      }
      const known = await this.writer.sameAs(target, text);
      const since = input.since ?? String(row.since).slice(0, 10);
      const id = known?.memory_id ?? newMemoryId();
      if (!known) {
        await this.files.write(
          target,
          [
            ...(replaced ? [{ op: 'toPast' as const, id: replaced.memory_id, until: since }] : []),
            {
              op: 'add' as const,
              fact: { id, text, since, source: row.source, confirmedBy: [userRef(person.userId)], kind: input.kind ?? (isFactKind(row.fact_kind) ? row.fact_kind : 'fact'), replaces: replaced?.memory_id ?? null },
            },
          ],
          { userId: person.userId, name: person.name, agent: null },
        );
      }
      await this.db.query(`UPDATE "memory_suggestions" SET "status" = 'added', "decided_by" = $2, "memory_id" = $3, "handled_at" = now() WHERE "id" = $1`, [row.id, person.userId, id]);
      return id;
    } catch (error) {
      await this.db.query(`UPDATE "memory_suggestions" SET "status" = 'pending' WHERE "id" = $1 AND "status" = 'deciding'`, [row.id]);
      throw error;
    }
  }

  /** Not now: dismissed, and the fact's fingerprint kept 90 days for that scope so it isn't suggested again. */
  async dismiss(ctx: ReaderContext, person: { userId: string }, suggestionId: string): Promise<void> {
    await this.expire(ctx.workspaceId);
    const row = await this.row(ctx, suggestionId);
    if (!row) throw notFound('That suggestion was not found.');
    if (!this.views.canEditFile(ctx, { scope: row.scope, team_id: row.team_id })) throw forbidden('Only people who can change that memory answer this.');
    const done = returned(
      await this.db.query(
        `UPDATE "memory_suggestions" SET "status" = 'dismissed', "decided_by" = $2, "handled_at" = now() WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`,
        [row.id, person.userId],
      ),
    );
    if (!done.length) throw conflict(row.status === 'expired' ? 'This suggestion expired.' : 'Someone answered this suggestion already.');
    await this.db.query(`INSERT INTO "memory_declined" ("workspace_id", "scope_key", "fingerprint", "declined_by") VALUES ($1, $2, $3, $4)`, [
      ctx.workspaceId,
      row.scope_key || scopeKey({ scope: row.scope, teamId: row.team_id, projectId: row.project_id, userId: null }),
      this.index.fingerprint(row.text),
      person.userId,
    ]);
  }
}
