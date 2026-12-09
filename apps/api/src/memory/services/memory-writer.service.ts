import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError } from '../../common/lib/errors.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { type AudienceDecision, audienceDecision, type Evidence } from '../lib/audience.js';
import type { MemoryEdit } from '../lib/memory-file.js';
import { newMemoryId } from '../lib/memory-ids.js';
import { FACT_MAX_CHARS, type FactKind, isFactKind } from '../lib/memory-limits.js';
import { type MemoryScope, scopeKey, shareToOf, userRef } from '../lib/memory-scope.js';
import { neverStore, type NeverStoreReason } from '../lib/never-store.js';
import { audienceOf, canOpenIn, MemoryAudienceService } from './memory-audience.service.js';
import { MemoryFilesService, type MemoryTarget } from './memory-files.service.js';
import { type MemoryFactRow, MemoryIndexService, type MemoryReader } from './memory-index.service.js';
import { MemorySettingsService } from './memory-settings.service.js';
import { OTTERFLO_AGENT } from './memory-storage.service.js';

/** Trigram similarity at or above which two facts are the same (contracts/memory.md, "After the model", Dedupe). */
export const SAME_FACT_SIMILARITY = 0.8;
/** Forgetting sticks this long, and Not now this long (contracts/memory.md, "Tombstones"). */
export const FORGOTTEN_DAYS = 180;
export const DECLINED_DAYS = 90;
/** Suggestions wait this long, and at most this many per scope (contracts/memory.md, "Ask first: suggestions"). */
export const SUGGESTION_DAYS = 14;
export const SUGGESTIONS_PER_SCOPE = 30;

/** A fact Otterflo learned, before the checks (contracts/memory.md, "Writing memories"). */
export interface Candidate {
  text: string;
  kind?: FactKind | null;
  since?: string | null;
  scope: MemoryScope;
  teamId?: string | null;
  projectId?: string | null;
  /** A current memory it replaces. */
  replaces?: string | null;
  /**
   * A personal candidate's `shareTo`: the shared scope it is about, when the work was mixed and
   * the model named one of the touched teamspaces (contracts/memory.md, "Where the work was").
   */
  shareTo?: string | null;
}

/** Where a candidate came from, and for whom. */
export interface SaveContext {
  workspaceId: string;
  /** The person the work was for: the chat's poster, the task run's person. */
  person: { userId: string; name: string };
  /** The agent it is saved as: `otterflo` for extraction, the run's agent for remember. */
  agent: ActingAgent;
  from: 'extraction' | 'remember';
  runId?: string | null;
  chatId?: string | null;
  taskId?: string | null;
  /** A typed link (contracts/memory.md, "Sources"). */
  source: string | null;
  evidence: Evidence;
  /** The model's refs, kept with a suggestion. */
  evidenceRefs?: string[];
  reason?: string | null;
}

export type SaveResult =
  | { status: 'saved'; memoryId: string; target: MemoryTarget; noteId: string | null; replaced: string | null }
  | { status: 'saved_for_person'; memoryId: string; target: MemoryTarget; noteId: string | null; shareTo: string | null; hidden: boolean; wanted: MemoryTarget }
  | { status: 'suggested'; suggestionId: string; target: MemoryTarget; noteId: string | null }
  | { status: 'known'; memoryId: string; target: MemoryTarget }
  | { status: 'dropped'; reason: 'secret' | 'category' | 'too_long' | 'forgotten' | 'declined' | 'pending' | 'learn_off' | 'full' | 'off'; target: MemoryTarget | null };

const today = () => new Date().toISOString().slice(0, 10);

/** One line of plain text within the limit, or null. */
export function cleanFactText(text: string): string | null {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean && clean.length <= FACT_MAX_CHARS ? clean : null;
}

/**
 * Otterflo's own saves (contracts/memory.md, "Writing memories"): a candidate from extraction or an
 * agent's remember goes through Never stored, the audience rule, dedupe, the tombstones, the
 * person's Learn about me and the scope's mode, then is written to its file (or suggested under
 * Ask first), with a note for the chat or task line and Recently remembered.
 */
@Injectable()
export class MemoryWriterService {
  private readonly logger = new Logger(MemoryWriterService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly files: MemoryFilesService,
    private readonly index: MemoryIndexService,
    private readonly settings: MemorySettingsService,
    private readonly audience: MemoryAudienceService,
  ) {}

  /** The audience rule for a candidate's scope: `pass`, or why it stays personal. */
  async decide(workspaceId: string, target: Pick<MemoryTarget, 'scope' | 'rootId' | 'userId'>, evidence: Evidence): Promise<AudienceDecision> {
    if (target.scope === 'personal') return evidence.personalOnly ? 'hidden' : 'pass';
    const chatRoots = evidence.roots;
    const snapshot = await this.audience.snapshot(workspaceId, chatRoots);
    return audienceDecision({ people: audienceOf(snapshot, target) }, evidence, (userId, rootId) => canOpenIn(snapshot, userId, rootId));
  }

  /** Saves a candidate, or says why not. Errors from storage pass through; a full file is `dropped: full`. */
  async save(candidate: Candidate, context: SaveContext): Promise<SaveResult> {
    const { workspaceId, person } = context;
    if (!(await this.settings.enabled(workspaceId))) return { status: 'dropped', reason: 'off', target: null };
    const text = cleanFactText(candidate.text);
    if (!text) return { status: 'dropped', reason: 'too_long', target: null };
    const refused = neverStore(text, { secrets: await this.index.secretsOf(workspaceId), categories: true });
    if (refused) return { status: 'dropped', reason: refused, target: null };

    const wanted = await this.files.target(workspaceId, { scope: candidate.scope, teamId: candidate.teamId ?? null, projectId: candidate.projectId ?? null, userId: candidate.scope === 'personal' ? person.userId : null }, person);
    const decision = await this.decide(workspaceId, wanted, context.evidence);
    const personal = wanted.scope === 'personal' || decision !== 'pass';
    const target = personal && wanted.scope !== 'personal' ? await this.files.target(workspaceId, { scope: 'personal', teamId: null, projectId: null, userId: person.userId }, person) : wanted;
    const hidden = decision === 'hidden';
    const shareTo = hidden ? null : wanted.scope !== 'personal' ? (personal ? shareToOf(wanted) : null) : (candidate.shareTo ?? null);

    if (target.scope === 'personal' && !(await this.settings.learnAboutMe(workspaceId, person.userId))) return { status: 'dropped', reason: 'learn_off', target };

    const key = scopeKey(target);
    // A replace whose target isn't current there is an add. The fact it replaces is the same only
    // in the same words: a changed date reads much like the old one.
    const current = candidate.replaces ? await this.currentIn(target, candidate.replaces) : null;
    const known = await this.sameAs(target, text, current?.memory_id ?? null);
    if (known) return { status: 'known', memoryId: known.memory_id, target };
    if (await this.pendingLike(workspaceId, key, text)) return { status: 'dropped', reason: 'pending', target };
    const stuck = await this.tombstoned(workspaceId, key, text);
    if (stuck) return { status: 'dropped', reason: stuck, target };
    const since = candidate.since && /^\d{4}-\d{2}-\d{2}$/.test(candidate.since) ? candidate.since : today();
    const kind = isFactKind(candidate.kind) ? candidate.kind : 'fact';

    if (target.scope !== 'personal' && (await this.settings.modeFor(workspaceId, { scope: target.scope, teamId: target.teamId })) === 'ask') {
      const suggestionId = await this.suggest(target, { text, kind, since, replaces: current?.memory_id ?? null }, { ...context, from: context.from });
      const noteId = await this.note(context, target, { action: 'suggested', suggestionId, memoryId: null, text, was: current?.text ?? null, shareTo: null, hidden: false });
      return { status: 'suggested', suggestionId, target, noteId };
    }

    const id = newMemoryId();
    const edits: MemoryEdit[] = [];
    if (current) edits.push({ op: 'toPast', id: current.memory_id, until: since });
    edits.push({
      op: 'add',
      fact: { id, text, since, source: context.source, confirmedBy: [], kind, replaces: current?.memory_id ?? null, shareTo, hidden },
    });
    try {
      await this.files.write(target, edits, { userId: person.userId, name: person.name, agent: context.agent, runId: context.runId ?? null }, { reason: context.reason ?? null });
    } catch (error) {
      if (error instanceof AppError && error.code === 'memory_full') return { status: 'dropped', reason: 'full', target };
      throw error;
    }
    const action = (personal && wanted.scope !== 'personal') || shareTo ? 'kept_personal' : current ? 'replaced' : 'saved';
    const noteId = await this.note(context, target, { action, suggestionId: null, memoryId: id, text, was: current?.text ?? null, shareTo, hidden });
    if (personal && wanted.scope !== 'personal') return { status: 'saved_for_person', memoryId: id, target, noteId, shareTo, hidden, wanted };
    return { status: 'saved', memoryId: id, target, noteId, replaced: current?.memory_id ?? null };
  }

  // --- the checks ------------------------------------------------------------------------------

  /** A current fact in the target's file that is the same: by fingerprint, or trigram similarity of 0.8 or more. */
  async sameAs(target: MemoryTarget, text: string, replacing: string | null = null): Promise<MemoryFactRow | null> {
    const file = await this.index.fileOf(target.workspaceId, target);
    if (!file) return null;
    const fp = this.index.fingerprint(text);
    const rows: Array<{ memory_id: string }> = await this.db.query(
      `SELECT "memory_id" FROM "memory_facts" WHERE "file_id" = $1 AND "section" = 'current'
         AND ("fingerprint" = $2 OR (similarity(lower("text"), lower($3)) >= $4 AND "memory_id" IS DISTINCT FROM $5))
       ORDER BY ("fingerprint" = $2) DESC, similarity(lower("text"), lower($3)) DESC LIMIT 1`,
      [file.id, fp, text, SAME_FACT_SIMILARITY, replacing],
    );
    if (!rows[0]) return null;
    return (await this.index.factsOfFile(file.id)).find((row) => row.memory_id === rows[0]!.memory_id) ?? null;
  }

  /** A pending suggestion for the same scope that says the same. */
  private async pendingLike(workspaceId: string, key: string, text: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "scope_key" = $2 AND "status" = 'pending'
         AND ("fingerprint" = ANY($3::text[]) OR similarity(lower("text"), lower($4)) >= $5) LIMIT 1`,
      [workspaceId, key, this.index.fingerprints(text), text, SAME_FACT_SIMILARITY],
    );
    return rows.length > 0;
  }

  /** Forgotten there in the last 180 days, or declined in the last 90: Otterflo doesn't learn it again. */
  async tombstoned(workspaceId: string, key: string, text: string): Promise<'forgotten' | 'declined' | null> {
    const fps = this.index.fingerprints(text);
    const forgotten: unknown[] = await this.db.query(
      `SELECT 1 FROM "memory_forgotten" WHERE "workspace_id" = $1 AND "scope_key" = $2 AND "fingerprint" = ANY($3::text[]) AND "restored_at" IS NULL
         AND "forgotten_at" > now() - make_interval(days => $4) LIMIT 1`,
      [workspaceId, key, fps, FORGOTTEN_DAYS],
    );
    if (forgotten.length) return 'forgotten';
    const declined: unknown[] = await this.db.query(
      `SELECT 1 FROM "memory_declined" WHERE "workspace_id" = $1 AND "scope_key" = $2 AND "fingerprint" = ANY($3::text[]) AND "declined_at" > now() - make_interval(days => $4) LIMIT 1`,
      [workspaceId, key, fps, DECLINED_DAYS],
    );
    return declined.length ? 'declined' : null;
  }

  /** A current fact of the target's file by id, or null. */
  async currentIn(target: MemoryTarget, memoryId: string): Promise<MemoryFactRow | null> {
    const file = await this.index.fileOf(target.workspaceId, target);
    if (!file) return null;
    return (await this.index.factsOfFile(file.id)).find((row) => row.memory_id === memoryId && row.section === 'current') ?? null;
  }

  // --- suggestions and notes -------------------------------------------------------------------

  /** A suggestion under Ask first (contracts/memory.md, "Ask first: suggestions"); a 31st pending for the scope expires the oldest. */
  async suggest(
    target: MemoryTarget,
    fact: { text: string; kind: FactKind; since: string; replaces: string | null },
    context: Pick<SaveContext, 'workspaceId' | 'person' | 'runId' | 'chatId' | 'taskId' | 'source' | 'evidenceRefs' | 'reason'> & {
      /** The agent that asked; null for a person's own Suggest or Share. */
      agent: ActingAgent | null;
      from: 'extraction' | 'remember' | 'share' | 'person';
    },
  ): Promise<string> {
    if (target.scope === 'personal') throw new Error('Personal memories never ask.');
    const key = scopeKey(target);
    const rows: Array<{ id: string }> = await this.db.query(
      `INSERT INTO "memory_suggestions" ("workspace_id", "scope", "team_id", "project_id", "scope_key", "text", "fact_kind", "since", "replaces", "source", "evidence",
         "asker_id", "asker_agent", "run_id", "chat_id", "task_id", "from", "fingerprint", "reason", "expires_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, now() + make_interval(days => $20)) RETURNING "id"`,
      [
        target.workspaceId,
        target.scope,
        target.teamId,
        target.projectId,
        key,
        fact.text,
        fact.kind,
        fact.since,
        fact.replaces,
        context.source,
        JSON.stringify(context.evidenceRefs ?? []),
        context.person.userId,
        context.agent ? JSON.stringify({ id: context.agent.id, name: context.agent.name }) : null,
        context.runId ?? null,
        context.chatId ?? null,
        context.taskId ?? null,
        context.from,
        this.index.fingerprint(fact.text),
        context.reason ?? null,
        SUGGESTION_DAYS,
      ],
    );
    await this.db.query(
      `UPDATE "memory_suggestions" SET "status" = 'expired', "handled_at" = now()
       WHERE "id" IN (SELECT "id" FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "scope_key" = $2 AND "status" = 'pending' ORDER BY "created_at" DESC OFFSET $3)`,
      [target.workspaceId, key, SUGGESTIONS_PER_SCOPE],
    );
    return rows[0]!.id;
  }

  /** A note of an automatic save or suggestion: the chat's or task's line, Recently remembered, Undo's 7 days. */
  async note(
    context: Pick<SaveContext, 'workspaceId' | 'person' | 'runId' | 'chatId' | 'taskId'>,
    target: MemoryTarget,
    note: { action: 'saved' | 'replaced' | 'suggested' | 'kept_personal'; suggestionId: string | null; memoryId: string | null; text: string; was: string | null; shareTo: string | null; hidden: boolean },
  ): Promise<string | null> {
    try {
      const rows: Array<{ id: string }> = await this.db.query(
        `INSERT INTO "memory_notes" ("workspace_id", "chat_id", "task_id", "run_id", "memory_id", "suggestion_id", "action", "scope", "scope_key", "team_id", "project_id", "user_id", "text", "was", "share_to", "hidden")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING "id"`,
        [
          context.workspaceId,
          context.chatId ?? null,
          context.taskId ?? null,
          context.runId ?? null,
          note.memoryId,
          note.suggestionId,
          note.action,
          target.scope,
          scopeKey(target),
          target.teamId,
          target.projectId,
          context.person.userId,
          note.text,
          note.was,
          note.shareTo,
          note.hidden,
        ],
      );
      return rows[0]?.id ?? null;
    } catch (error) {
      this.logger.warn(`A memory note wasn't kept: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** The reader of a person, for the reader function. */
  static readerOf(workspaceId: string, userId: string, access: MemoryReader['access']): MemoryReader {
    return { workspaceId, userId, access };
  }

  /** Who confirmed: `user:<id>`. */
  static confirmer(userId: string): string {
    return userRef(userId);
  }

  /** The default agent for Otterflo's own saves. */
  static readonly otterflo = OTTERFLO_AGENT;
}
