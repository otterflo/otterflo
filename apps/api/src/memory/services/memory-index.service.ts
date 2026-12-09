import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { Keyring } from '../../encryption/lib/keyring.js';
import { SecretsService } from '../../secrets/services/secrets.service.js';
import type { RootAccess } from '../../sharing/lib/hidden-parts.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { folderKey } from '../../tasks/lib/task-paths.js';
import { fingerprint } from '../lib/fingerprint.js';
import { type ParsedFact, parseMemoryFile } from '../lib/memory-file.js';
import { MAX_FILE_BYTES } from '../lib/memory-limits.js';
import { isMemoryFileName, type MemoryScope, memoryPlace, parentPath, parseSource, personalMemoryLock, type SourceRef } from '../lib/memory-scope.js';
import { neverStore } from '../lib/never-store.js';
import { MemoryStorageService } from './memory-storage.service.js';

/** Raise when what the index derives from a file changes: every workspace is read again at start. */
export const MEMORY_INDEX_VERSION = 1;

/** The most of a memory file read at all: past 64 KiB only the start counts, past this nothing. */
const READ_CAP_BYTES = 1024 * 1024;

/** A storage change event (contracts/change-events.md), as memory reads it. */
export interface MemoryChangeEvent {
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  fromRootId?: string | null;
  parentId: string | null;
  kind: 'create' | 'update' | 'rename' | 'move' | 'delete' | 'restore';
  nodeKind: 'folder' | 'file';
  path: string;
  version: number | null;
  by?: Author | null;
}

/** Who made a version, as the index keeps it. */
export interface IndexedAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

/** A memory file row. */
export interface MemoryFileRow {
  id: string;
  workspace_id: string;
  node_id: string | null;
  root_id: string | null;
  scope: MemoryScope;
  team_id: string | null;
  project_id: string | null;
  user_id: string | null;
  path: string;
  version: number;
  bytes: number;
  facts: number;
  past: number;
  problem: 'over_limit' | 'unreadable' | null;
}

/** A fact row, joined with its file's place. */
export interface MemoryFactRow {
  file_id: string;
  ordinal: number;
  workspace_id: string;
  memory_id: string;
  section: 'current' | 'past';
  text: string;
  kind: string;
  since: string;
  since_seen: boolean;
  until: string | null;
  source: SourceRef | null;
  confirmed_by: string[];
  replaces: string | null;
  share_to: string | null;
  hidden: boolean;
  secret: boolean;
  fingerprint: string;
  added_by: IndexedAuthor | null;
  added_at: Date | null;
  scope: MemoryScope;
  team_id: string | null;
  project_id: string | null;
  user_id: string | null;
  root_id: string | null;
  node_id: string | null;
  path: string;
  version: number;
  /** With a text query: `ts_rank_cd` against it. */
  rank?: number;
}

/** Where a memory file is: its scope and what names it. */
export interface MemoryFilePlace {
  workspaceId: string;
  nodeId: string | null;
  rootId: string | null;
  scope: MemoryScope;
  teamId: string | null;
  projectId: string | null;
  userId: string | null;
  path: string;
}

/** Whose reads a query is for (contracts/memory.md, "Queries"): what they can open now. */
export interface MemoryReader {
  workspaceId: string;
  userId: string;
  access: RootAccess;
}

/** A read of the reader function: which files, and how. */
export interface FactQuery {
  /** Only these files (by id), within what the reader can open. */
  fileIds?: readonly string[];
  /** Only these scope kinds. */
  scopes?: readonly MemoryScope[];
  section?: 'current' | 'past' | 'both';
  /** Search's words (`simple` configuration), as `websearch_to_tsquery` reads them. */
  q?: string | null;
  /** Instead of `q`: a `to_tsquery('simple')` text, as `answerQuery` builds it (recall: any of the words). */
  tsquery?: string | null;
  /** For agents: secret lines are never returned. */
  forAgents?: boolean;
  /** Personal memories: false leaves them out (a shared chat's or a task's reads). */
  personal?: boolean;
  /** Hidden personal memories: false leaves them out. */
  hidden?: boolean;
  memoryIds?: readonly string[];
  limit?: number;
}

const FILE_COLUMNS = `f."id", f."workspace_id", f."node_id", f."root_id", f."scope", f."team_id", f."project_id", f."user_id", f."path", f."version", f."bytes", f."facts", f."past", f."problem"`;

/** Text, as a memory file reads it: UTF-8 with its byte order mark kept (round trips keep it), or null for binary. */
export function decodeMemoryText(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The first 64 KiB of a file's text, cut at a line so no fact is read half. */
export function firstBytes(text: string): { text: string; truncated: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= MAX_FILE_BYTES) return { text, truncated: false };
  const head = bytes.subarray(0, MAX_FILE_BYTES).toString('utf8').replace(/�$/, '');
  const cut = head.lastIndexOf('\n');
  return { text: cut > 0 ? head.slice(0, cut + 1) : head, truncated: true };
}

const authorOf = (author: Author | null | undefined): IndexedAuthor | null =>
  author ? { userId: author.userId ?? null, name: author.name, agent: author.agent ? { id: author.agent.id, name: author.agent.name } : null } : null;

const isGone = (error: unknown) => error instanceof StorageError && (error.status === 404 || error.status === 410);

const today = () => new Date().toISOString().slice(0, 10);

/**
 * The memory index (contracts/memory.md, "The index"): every memory file's facts in Postgres,
 * derived from the files and the workspace's store, rebuilt at will. It reads a file as storage
 * has it now, so events can come in any order, and it is the one place facts are read from: the
 * reader function returns only facts in files the reader can open, failing closed.
 */
@Injectable()
export class MemoryIndexService {
  private readonly logger = new Logger(MemoryIndexService.name);
  private readonly secretValues = new Map<string, { values: string[]; until: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: MemoryStorageService,
    private readonly keyring: Keyring,
    private readonly secrets: SecretsService,
  ) {}

  // --- fingerprints and secrets ----------------------------------------------------------------

  /** A fact's fingerprint with the current key. */
  fingerprint(text: string): string {
    return fingerprint(text, this.keyring.current('memory-fingerprint'));
  }

  /** A fact's fingerprints with every key a tombstone may have been made with. */
  fingerprints(text: string): string[] {
    return [...new Set(this.keyring.macKeys('memory-fingerprint').verify.map((key) => fingerprint(text, key)))];
  }

  /** The workspace's stored secrets' values, for "Never stored", kept a minute. Never logged. */
  async secretsOf(workspaceId: string): Promise<string[]> {
    const cached = this.secretValues.get(workspaceId);
    if (cached && cached.until > Date.now()) return cached.values;
    let values: string[] = [];
    try {
      const rows = await this.secrets.rows(workspaceId);
      values = rows.map((row) => this.secrets.open(row)).filter((value): value is string => !!value && value.length >= 6);
    } catch (error) {
      this.logger.warn(`Secrets of ${workspaceId} weren't read for memory: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.secretValues.set(workspaceId, { values, until: Date.now() + 60_000 });
    if (this.secretValues.size > 500) this.secretValues.delete(this.secretValues.keys().next().value!);
    return values;
  }

  // --- places ----------------------------------------------------------------------------------

  /** Where a file at `path` in `rootId` is memory, or null: a team folder's top, a person root's top, or beside a project.md. */
  async placeOf(workspaceId: string, rootId: string, nodeId: string, path: string): Promise<MemoryFilePlace | null> {
    const names = path.split('/').filter(Boolean);
    if (!names.length || !isMemoryFileName(names.at(-1)!)) return null;
    // A person root is memory only while its person is a member: after they leave, a late change
    // event never indexes their file again (contracts/memory.md, "Leaving the workspace").
    const rows: Array<{ team_id: string | null; user_id: string | null }> = await this.db.query(
      `SELECT (SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2) AS "team_id",
              (SELECT pr."user_id" FROM "person_roots" pr
                WHERE pr."workspace_id" = $1 AND pr."root_id" = $2
                  AND EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = pr."workspace_id" AND m."user_id" = pr."user_id")) AS "user_id"`,
      [workspaceId, rootId],
    );
    const teamId = rows[0]?.team_id ?? null;
    const userId = rows[0]?.user_id ?? null;
    let projectId: string | null = null;
    if (teamId && names.length >= 3) {
      const projects: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2 AND "folder_key" = $3 LIMIT 1`, [
        workspaceId,
        rootId,
        folderKey(parentPath(path)),
      ]);
      projectId = projects[0]?.id ?? null;
    }
    const scope = memoryPlace({ path, root: teamId ? 'team' : userId ? 'person' : 'other', projectFolder: projectId !== null });
    if (!scope) return null;
    return { workspaceId, nodeId, rootId, scope, teamId, projectId: scope === 'project' ? projectId : null, userId: scope === 'personal' ? userId : null, path };
  }

  // --- indexing --------------------------------------------------------------------------------

  /**
   * Indexes one file's text: its row, and its facts replaced. A fact already indexed (by id)
   * keeps when the index first saw it, its `since` if it had none, and who added it; a new one is
   * the version's author's. `renamed` carries those over from an `h_` id a write just adopted.
   */
  async indexText(
    place: MemoryFilePlace,
    text: string | null,
    info: { version: number; seq?: number | null; author: IndexedAuthor | null; bytes: number; renamed?: ReadonlyMap<string, string> },
    manager?: EntityManager,
  ): Promise<string | null> {
    // One transaction: a reader never sees a file's facts half replaced, and two writers of the
    // same file take turns on its row.
    if (!manager) return this.db.transaction((tx) => this.indexText(place, text, info, tx));
    // A person's file waits for their leaving to finish, or their leaving waits for it.
    if (place.scope === 'personal' && place.userId) {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [personalMemoryLock(place.workspaceId, place.userId)]);
    }
    const read = text === null ? null : firstBytes(text);
    const problem = text === null ? 'unreadable' : read!.truncated || info.bytes > MAX_FILE_BYTES ? 'over_limit' : null;
    const parsed = read ? parseMemoryFile(read.text).facts : [];
    const fileRows: Array<{ id: string }> = place.nodeId
      ? await manager.query(
          // A person's file only while they are a member: one who left while it was read gets no row.
          `INSERT INTO "memory_files" ("workspace_id", "node_id", "root_id", "scope", "team_id", "project_id", "user_id", "path", "version", "event_seq", "bytes", "problem", "indexed_at")
           SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, $6::uuid, $7::uuid, $8::text, $9::int, $10::bigint, $11::int, $12::text, now()
           WHERE $4::text <> 'personal' OR EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = $1::uuid AND m."user_id" = $7::uuid)
           ON CONFLICT ("node_id") WHERE "node_id" IS NOT NULL DO UPDATE SET "root_id" = EXCLUDED."root_id", "scope" = EXCLUDED."scope", "team_id" = EXCLUDED."team_id",
             "project_id" = EXCLUDED."project_id", "user_id" = EXCLUDED."user_id", "path" = EXCLUDED."path", "version" = EXCLUDED."version",
             "event_seq" = COALESCE(EXCLUDED."event_seq", "memory_files"."event_seq"), "bytes" = EXCLUDED."bytes", "problem" = EXCLUDED."problem", "indexed_at" = now()
           RETURNING "id"`,
          [place.workspaceId, place.nodeId, place.rootId, place.scope, place.teamId, place.projectId, place.userId, place.path, info.version, info.seq ?? null, info.bytes, problem],
        )
      : await manager.query(
          `INSERT INTO "memory_files" ("workspace_id", "node_id", "root_id", "scope", "path", "version", "bytes", "problem", "indexed_at")
           VALUES ($1, NULL, NULL, 'workspace', '/MEMORY.md', $2, $3, $4, now())
           ON CONFLICT ("workspace_id") WHERE "scope" = 'workspace' DO UPDATE SET "version" = EXCLUDED."version", "bytes" = EXCLUDED."bytes", "problem" = EXCLUDED."problem", "indexed_at" = now()
           RETURNING "id"`,
          [place.workspaceId, info.version, info.bytes, problem],
        );
    const fileId = fileRows[0]?.id;
    if (!fileId) return null;
    const before: Array<{ memory_id: string; since: string; since_seen: boolean; added_by: IndexedAuthor | null; added_at: Date | null; source: SourceRef | null; confirmed_by: string[] }> =
      await manager.query(`SELECT "memory_id", "since"::text AS "since", "since_seen", "added_by", "added_at", "source", "confirmed_by" FROM "memory_facts" WHERE "file_id" = $1`, [fileId]);
    const known = new Map(before.map((row) => [row.memory_id, row]));
    for (const [from, to] of info.renamed ?? []) {
      const row = known.get(from);
      if (row && !known.has(to)) known.set(to, row);
    }
    const secrets = parsed.length ? await this.secretsOf(place.workspaceId) : [];
    const day = today();
    const rows = parsed.map((fact) => this.factRow(place, fileId, fact, known.get(fact.id) ?? null, info, secrets, day));
    await manager.query(`DELETE FROM "memory_facts" WHERE "file_id" = $1`, [fileId]);
    if (rows.length) {
      await manager.query(
        `INSERT INTO "memory_facts" ("file_id", "ordinal", "workspace_id", "memory_id", "section", "text", "kind", "since", "since_seen", "until", "source", "confirmed_by",
           "replaces", "share_to", "hidden", "secret", "fingerprint", "added_by", "added_at")
         SELECT $1, r."ordinal", $2, r."memory_id", r."section", r."text", r."kind", r."since"::date, r."since_seen", r."until"::date, r."source", r."confirmed_by",
           r."replaces", r."share_to", r."hidden", r."secret", r."fingerprint", r."added_by", r."added_at"
         FROM jsonb_to_recordset($3::jsonb) AS r("ordinal" int, "memory_id" text, "section" text, "text" text, "kind" text, "since" text, "since_seen" boolean, "until" text,
           "source" jsonb, "confirmed_by" text[], "replaces" text, "share_to" text, "hidden" boolean, "secret" boolean, "fingerprint" text, "added_by" jsonb, "added_at" timestamptz)`,
        [fileId, place.workspaceId, JSON.stringify(rows)],
      );
    }
    await manager.query(
      `UPDATE "memory_files" SET "facts" = $2, "past" = $3 WHERE "id" = $1`,
      [fileId, rows.filter((row) => row.section === 'current').length, rows.filter((row) => row.section === 'past').length],
    );
    return fileId;
  }

  private factRow(
    place: MemoryFilePlace,
    fileId: string,
    fact: ParsedFact,
    known: { since: string; since_seen: boolean; added_by: IndexedAuthor | null; added_at: Date | null; source: SourceRef | null; confirmed_by: string[] } | null,
    info: { version: number; author: IndexedAuthor | null },
    secrets: readonly string[],
    day: string,
  ) {
    const meta = fact.meta;
    const personMade = info.author && !info.author.agent && info.author.userId && !info.author.userId.startsWith('otterflo') ? info.author.userId : null;
    // A shared file's comments are text its editors can type: a confirmation, or "added by" a person,
    // counts only when it was indexed before or names this version's own author (every Otterflo write
    // confirms as the person it acts for). So nobody makes a line read "Confirmed by" or "Added by"
    // someone else, which agents rank higher and people trust (security review 2026-12-08).
    const shared = place.scope !== 'personal';
    const vouched = (ref: string) => !shared || (known?.confirmed_by ?? []).includes(ref) || (personMade !== null && ref === `user:${personMade}`);
    const named = meta.source ? parseSource(meta.source) : null;
    const forgedPerson =
      shared && named?.type === 'person' && named.id !== personMade && !(known?.source?.type === 'person' && known.source.id === named.id);
    // A line without a comment: the version that added it is its source, and its author confirmed it when a person made it.
    const source = named ? (forgedPerson ? (known?.source ?? null) : named) : fact.hasComment ? null : (known?.source ?? (place.nodeId ? { type: 'file' as const, id: place.nodeId, sub: String(info.version) } : null));
    const confirmedBy = (meta.confirmedBy.length || fact.hasComment ? meta.confirmedBy : (known?.confirmed_by ?? (personMade ? [`user:${personMade}`] : []))).filter(vouched);
    const until = meta.until;
    return {
      file_id: fileId,
      ordinal: fact.ordinal,
      memory_id: fact.id,
      // A current fact whose `until` has come is past already (contracts/memory.md, "Round trip").
      section: fact.section === 'current' && until && until <= day ? 'past' : fact.section,
      text: fact.text,
      kind: meta.kind ?? 'fact',
      since: meta.since ?? known?.since ?? day,
      since_seen: !meta.since,
      until,
      source,
      confirmed_by: confirmedBy,
      replaces: meta.replaces,
      share_to: place.scope === 'personal' ? meta.shareTo : null,
      hidden: place.scope === 'personal' && meta.hidden,
      secret: neverStore(fact.text, { secrets }) !== null,
      fingerprint: this.fingerprint(fact.text),
      added_by: known?.added_by ?? info.author,
      added_at: known?.added_at ?? new Date(),
    };
  }

  /** Reads a file from storage and indexes it, or takes its rows out when it's gone or no longer memory. */
  async indexNode(workspaceId: string, rootId: string, nodeId: string, seq: number | null = null): Promise<void> {
    const reader = await this.storage.reader(workspaceId, rootId);
    const node = await reader.node(nodeId);
    if (!node || node.kind !== 'file') return this.removeNodes([nodeId]);
    const place = await this.placeOf(workspaceId, node.rootId, node.id, node.path);
    if (!place) return this.removeNodes([nodeId]);
    let text: string | null;
    let version = node.version ?? 0;
    try {
      const content = await reader.files.readContent(node.id, undefined, { maxBytes: READ_CAP_BYTES });
      text = decodeMemoryText(content.bytes);
      version = content.version ?? version;
    } catch (error) {
      if (error instanceof FileTooLargeError) text = '';
      else if (isGone(error)) return this.removeNodes([nodeId]);
      else throw error;
    }
    await this.indexText(place, text, { version, seq, author: authorOf(node.updatedBy), bytes: node.size ?? Buffer.byteLength(text ?? '') });
  }

  /** Whether a later event already wrote this file's row (events can come late). */
  private async appliedSince(nodeId: string, seq: number): Promise<boolean> {
    const rows: unknown[] = await this.db.query(`SELECT 1 FROM "memory_files" WHERE "node_id" = $1 AND "event_seq" IS NOT NULL AND "event_seq" > $2`, [nodeId, seq]);
    return rows.length > 0;
  }

  /**
   * Applies one storage change event (contracts/memory.md, "Kept current"): MEMORY.md files in a
   * memory place, project.md files (a folder becoming a project, or ceasing to), and folders that
   * were renamed, moved, restored or deleted. Everything else is ignored cheaply.
   */
  async applyEvent(event: MemoryChangeEvent): Promise<void> {
    if (!isUuid(event.nodeId) || !isUuid(event.workspaceId) || typeof event.path !== 'string') return;
    const seq = Number.isSafeInteger(event.seq) ? event.seq : null;
    const name = event.path.split('/').filter(Boolean).at(-1) ?? '';
    try {
      if (event.nodeKind === 'folder') {
        if (event.kind === 'delete') return await this.folderGone(event.workspaceId, event.rootId, event.path);
        if (event.kind === 'rename' || event.kind === 'move' || event.kind === 'restore') return await this.reconcile(event.workspaceId, event.rootId, event.nodeId);
        return;
      }
      if (name.toLowerCase() === 'project.md') return await this.projectFileChanged(event);
      const indexed = await this.isIndexed(event.nodeId);
      if (!isMemoryFileName(name) && !indexed) return;
      if (seq !== null && (await this.appliedSince(event.nodeId, seq))) return;
      if (event.kind === 'delete') return await this.removeNodes([event.nodeId]);
      await this.indexNode(event.workspaceId, event.rootId, event.nodeId, seq);
    } catch (error) {
      if (isGone(error)) return;
      throw error;
    }
  }

  private async isIndexed(nodeId: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(`SELECT 1 FROM "memory_files" WHERE "node_id" = $1`, [nodeId]);
    return rows.length > 0;
  }

  /** A project.md made, changed, moved or deleted: its folder's MEMORY.md comes into memory or leaves it. */
  private async projectFileChanged(event: MemoryChangeEvent): Promise<void> {
    const folder = parentPath(event.path);
    const reader = await this.storage.reader(event.workspaceId, event.rootId);
    const memory = await reader.files.resolve(`${folder}/MEMORY.md`).catch(() => null);
    if (memory?.kind === 'file') {
      // The task index sets the project's row from the same event: give it a moment, then read the place.
      await new Promise((resolve) => setTimeout(resolve, 250));
      await this.indexNode(event.workspaceId, memory.rootId, memory.id);
    }
    // A project.md moved away or deleted: what was memory beside it before isn't any more.
    const stale: Array<{ node_id: string; root_id: string }> = await this.db.query(
      `SELECT "node_id", "root_id" FROM "memory_files" WHERE "workspace_id" = $1 AND "scope" = 'project'
         AND "project_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "project_index" p WHERE p."id" = "memory_files"."project_id")`,
      [event.workspaceId],
    );
    for (const row of stale) await this.indexNode(event.workspaceId, row.root_id, row.node_id);
  }

  /** A folder renamed, moved or restored: memory files under it get their new paths and places, and new ones are read. */
  async reconcile(workspaceId: string, rootId: string, folderId: string): Promise<void> {
    const reader = await this.storage.reader(workspaceId, rootId);
    const { nodes } = await reader.files.list({ under: folderId });
    const files = nodes.filter((node: StorageNode) => node.kind === 'file' && (isMemoryFileName(node.name) || node.name.toLowerCase() === 'project.md'));
    const memoryFiles = files.filter((node) => isMemoryFileName(node.name));
    const projectFolders = new Set(files.filter((node) => node.name.toLowerCase() === 'project.md').map((node) => parentPath(node.path).toLowerCase()));
    for (const node of memoryFiles) {
      await this.indexNode(workspaceId, node.rootId, node.id);
      // Beside a project.md the task index may not have placed yet (its own consumer reads the same event): wait for it a moment.
      if (!projectFolders.has(parentPath(node.path).toLowerCase())) continue;
      for (let tries = 0; tries < 10 && !(await this.isProjectFile(node.id)); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await this.indexNode(workspaceId, node.rootId, node.id);
      }
    }
    // A file of this folder moved to another root: its old row is checked against storage.
    const known: Array<{ node_id: string; root_id: string }> = await this.db.query(
      `SELECT "node_id", "root_id" FROM "memory_files" WHERE "workspace_id" = $1 AND "node_id" IS NOT NULL AND "root_id" <> $2 AND "node_id" = ANY($3::uuid[])`,
      [workspaceId, rootId, memoryFiles.map((node) => node.id)],
    );
    for (const row of known) await this.indexNode(workspaceId, rootId, row.node_id);
  }

  private async isProjectFile(nodeId: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(`SELECT 1 FROM "memory_files" WHERE "node_id" = $1 AND "scope" = 'project'`, [nodeId]);
    return rows.length > 0;
  }

  /** A folder deleted: every memory file under its path goes, unless a folder is live there again (events can come late). */
  async folderGone(workspaceId: string, rootId: string, folderPath: string): Promise<void> {
    const reader = await this.storage.reader(workspaceId, rootId);
    const live = await reader.files.resolve(folderPath).catch(() => null);
    if (live?.kind === 'folder' && live.rootId === rootId) return this.reconcile(workspaceId, rootId, live.id);
    await this.db.query(
      `DELETE FROM "memory_files" WHERE "workspace_id" = $1 AND "root_id" = $2 AND (lower("path") = $3 OR starts_with(lower("path"), $3 || '/'))`,
      [workspaceId, rootId, folderPath.toLowerCase()],
    );
  }

  async removeNodes(nodeIds: readonly string[]): Promise<void> {
    const ids = nodeIds.filter(isUuid);
    if (ids.length) await this.db.query(`DELETE FROM "memory_files" WHERE "node_id" = ANY($1::uuid[])`, [ids]);
  }

  /** A team deleted, or a person's root archived: every memory in it goes at once. */
  async removeRoot(workspaceId: string, rootId: string): Promise<void> {
    await this.db.query(`DELETE FROM "memory_files" WHERE "workspace_id" = $1 AND "root_id" = $2`, [workspaceId, rootId]);
  }

  /** Someone left (contracts/memory.md, "Leaving the workspace"): their personal rows, settings, pending suggestions and tombstones go now. */
  async personLeft(workspaceId: string, userId: string): Promise<void> {
    await this.db.query(`DELETE FROM "memory_files" WHERE "workspace_id" = $1 AND "scope" = 'personal' AND "user_id" = $2`, [workspaceId, userId]);
    await this.db.query(`DELETE FROM "memory_forgotten" WHERE "workspace_id" = $1 AND "scope_key" = $2`, [workspaceId, `personal:${userId}`]);
    await this.db.query(`DELETE FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "asker_id" = $2 AND "status" = 'pending'`, [workspaceId, userId]);
    await this.db.query(`DELETE FROM "member_memory_settings" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
  }

  /** A team deleted (contracts/memory.md, "Deleting a teamspace"): its rows, its pending suggestions and its mode go now. */
  async teamDeleted(workspaceId: string, teamId: string, rootId: string | null): Promise<void> {
    await this.db.query(`DELETE FROM "memory_files" WHERE "workspace_id" = $1 AND ("team_id" = $2 OR ($3::uuid IS NOT NULL AND "root_id" = $3::uuid))`, [workspaceId, teamId, rootId]);
    await this.db.query(`DELETE FROM "memory_suggestions" WHERE "workspace_id" = $1 AND "team_id" = $2`, [workspaceId, teamId]);
    await this.db.query(`DELETE FROM "team_memory_settings" WHERE "team_id" = $1`, [teamId]);
  }

  /**
   * Reads every memory file of a workspace again (contracts/memory.md, "Backfill and reindex"),
   * found without a tree walk: each team folder's top, each project's folder and each person
   * root's top. Rows of files that aren't there any more go.
   */
  async reindex(workspaceId: string): Promise<{ files: number; failed: number }> {
    const teams: Array<{ root_id: string; name: string }> = await this.db.query(`SELECT "root_id", "name" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    const projects: Array<{ root_id: string; folder_node_id: string | null; path: string }> = await this.db.query(
      `SELECT "root_id", "folder_node_id", "path" FROM "project_index" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    const people: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "person_roots" WHERE "workspace_id" = $1`, [workspaceId]);
    const seen = new Set<string>();
    let failed = 0;
    const visit = async (rootId: string, folderId: string) => {
      try {
        const reader = await this.storage.reader(workspaceId, rootId);
        const { nodes } = await reader.files.list({ under: folderId, depth: 1 });
        for (const node of nodes.filter((candidate: StorageNode) => candidate.kind === 'file' && isMemoryFileName(candidate.name))) {
          seen.add(node.id);
          await this.indexNode(workspaceId, rootId, node.id);
        }
      } catch (error) {
        if (isGone(error)) return;
        failed++;
        this.logger.warn(`Memory reindex of ${workspaceId}: a folder wasn't read: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    for (const team of teams) await visit(team.root_id, team.root_id);
    for (const project of projects) if (project.folder_node_id) await visit(project.root_id, project.folder_node_id);
    for (const person of people) await visit(person.root_id, person.root_id);
    const rows: Array<{ node_id: string }> = await this.db.query(`SELECT "node_id" FROM "memory_files" WHERE "workspace_id" = $1 AND "node_id" IS NOT NULL`, [workspaceId]);
    if (!failed) await this.removeNodes(rows.map((row) => row.node_id).filter((id) => !seen.has(id)));
    return { files: seen.size, failed };
  }

  // --- the reader function -------------------------------------------------------------------

  /** The SQL condition for files `reader` can open: the workspace's for members, team and project files in roots they open, their own personal file. */
  private readable(reader: MemoryReader, params: unknown[]): string {
    params.push(reader.workspaceId, reader.access.all, [...reader.access.roots], reader.userId);
    const [w, all, roots, user] = [params.length - 3, params.length - 2, params.length - 1, params.length];
    return `(f."workspace_id" = $${w} AND (f."scope" = 'workspace'
      OR (f."scope" IN ('team', 'project') AND f."root_id" IS NOT NULL AND ($${all}::boolean OR f."root_id" = ANY($${roots}::uuid[])))
      OR (f."scope" = 'personal' AND f."user_id" = $${user}::uuid)))`;
  }

  /** Whether `reader` is a member at all: someone with no access reads nothing (it fails closed). */
  private member(reader: MemoryReader): boolean {
    return reader.access.all || reader.access.roots.size > 0;
  }

  /** The memory files `reader` can open. */
  async files(reader: MemoryReader, filter: { scopes?: readonly MemoryScope[]; fileIds?: readonly string[] } = {}): Promise<MemoryFileRow[]> {
    if (!this.member(reader)) return [];
    const params: unknown[] = [];
    const where = [this.readable(reader, params)];
    if (filter.scopes) where.push(`f."scope" = ANY($${params.push(filter.scopes)}::text[])`);
    if (filter.fileIds) where.push(`f."id" = ANY($${params.push(filter.fileIds)}::uuid[])`);
    return this.db.query(`SELECT ${FILE_COLUMNS} FROM "memory_files" f WHERE ${where.join(' AND ')} ORDER BY f."path"`, params);
  }

  /** Facts in files `reader` can open, current first by ordinal; with `q`, ranked by match. */
  async facts(reader: MemoryReader, query: FactQuery = {}): Promise<MemoryFactRow[]> {
    if (!this.member(reader)) return [];
    const params: unknown[] = [];
    const where = [this.readable(reader, params)];
    if (query.fileIds) where.push(`f."id" = ANY($${params.push(query.fileIds)}::uuid[])`);
    if (query.scopes) where.push(`f."scope" = ANY($${params.push(query.scopes)}::text[])`);
    if (query.memoryIds) where.push(`m."memory_id" = ANY($${params.push(query.memoryIds)}::text[])`);
    const section = query.section ?? 'current';
    if (section !== 'both') where.push(`m."section" = $${params.push(section)}`);
    if (query.forAgents) where.push(`NOT m."secret"`);
    if (query.personal === false) where.push(`f."scope" <> 'personal'`);
    if (query.hidden === false) where.push(`NOT m."hidden"`);
    let rank = '0::real';
    let order = `f."path", m."section", m."ordinal"`;
    if (query.tsquery?.trim() || query.q?.trim()) {
      // A built tsquery (any of a question's words, as search answers build theirs), or search's words.
      const q = query.tsquery?.trim() ? `to_tsquery('simple', $${params.push(query.tsquery.trim())})` : `websearch_to_tsquery('simple', $${params.push(query.q!.trim())})`;
      where.push(`m."tsv" @@ ${q}`);
      rank = `ts_rank_cd(m."tsv", ${q})`;
      order = `"rank" DESC, (cardinality(m."confirmed_by") > 0) DESC, m."since" DESC, m."memory_id"`;
    }
    const limit = query.limit ? ` LIMIT $${params.push(query.limit)}` : '';
    return this.db.query(
      `SELECT m."file_id", m."ordinal", m."workspace_id", m."memory_id", m."section", m."text", m."kind", m."since"::text AS "since", m."since_seen", m."until"::text AS "until",
              m."source", m."confirmed_by", m."replaces", m."share_to", m."hidden", m."secret", m."fingerprint", m."added_by", m."added_at",
              f."scope", f."team_id", f."project_id", f."user_id", f."root_id", f."node_id", f."path", f."version", ${rank} AS "rank"
       FROM "memory_facts" m JOIN "memory_files" f ON f."id" = m."file_id"
       WHERE ${where.join(' AND ')} ORDER BY ${order}${limit}`,
      params,
    );
  }

  /** One fact by id, if `reader` can open its file (the first, if a copy has the same id). */
  async fact(reader: MemoryReader, memoryId: string): Promise<MemoryFactRow | null> {
    const rows = await this.facts(reader, { memoryIds: [memoryId], section: 'both', limit: 1 });
    return rows[0] ?? null;
  }

  /** A file's facts, whoever reads (for writes, which check access before). */
  async factsOfFile(fileId: string): Promise<MemoryFactRow[]> {
    return this.db.query(
      `SELECT m."file_id", m."ordinal", m."workspace_id", m."memory_id", m."section", m."text", m."kind", m."since"::text AS "since", m."since_seen", m."until"::text AS "until",
              m."source", m."confirmed_by", m."replaces", m."share_to", m."hidden", m."secret", m."fingerprint", m."added_by", m."added_at",
              f."scope", f."team_id", f."project_id", f."user_id", f."root_id", f."node_id", f."path", f."version"
       FROM "memory_facts" m JOIN "memory_files" f ON f."id" = m."file_id" WHERE m."file_id" = $1 ORDER BY m."ordinal"`,
      [fileId],
    );
  }

  /** The file row of a scope, or null when it has no file yet. */
  async fileOf(workspaceId: string, key: { scope: MemoryScope; teamId?: string | null; projectId?: string | null; userId?: string | null }): Promise<MemoryFileRow | null> {
    const rows: MemoryFileRow[] =
      key.scope === 'workspace'
        ? await this.db.query(`SELECT ${FILE_COLUMNS} FROM "memory_files" f WHERE f."workspace_id" = $1 AND f."scope" = 'workspace'`, [workspaceId])
        : key.scope === 'team'
          ? await this.db.query(`SELECT ${FILE_COLUMNS} FROM "memory_files" f WHERE f."workspace_id" = $1 AND f."scope" = 'team' AND f."team_id" = $2 ORDER BY f."indexed_at" LIMIT 1`, [workspaceId, key.teamId])
          : key.scope === 'project'
            ? await this.db.query(`SELECT ${FILE_COLUMNS} FROM "memory_files" f WHERE f."workspace_id" = $1 AND f."scope" = 'project' AND f."project_id" = $2 ORDER BY f."indexed_at" LIMIT 1`, [workspaceId, key.projectId])
            : await this.db.query(`SELECT ${FILE_COLUMNS} FROM "memory_files" f WHERE f."workspace_id" = $1 AND f."scope" = 'personal' AND f."user_id" = $2 ORDER BY f."indexed_at" LIMIT 1`, [workspaceId, key.userId]);
    return rows[0] ?? null;
  }

  /** Whether a workspace was indexed with this MEMORY_INDEX_VERSION (a lease in Redis decides who backfills). */
  async fileCount(workspaceId: string): Promise<number> {
    const rows: Array<{ n: string }> = await this.db.query(`SELECT count(*)::text AS "n" FROM "memory_files" WHERE "workspace_id" = $1`, [workspaceId]);
    return Number(rows[0]?.n ?? 0);
  }
}
