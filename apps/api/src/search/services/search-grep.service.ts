import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { StorageError, storageJson } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { RootGrants } from '../../tokens/lib/access-token.js';
import { decodeJwt } from '../../tokens/lib/jwt.js';
import { type GrepQuery, type IndexQuery, narrow, toSql } from '../lib/grep-query.js';
import { cleanText } from '../lib/text.js';
import { GREP_FROM } from './search-backfill.service.js';
import { SearchStorageService } from './search-storage.service.js';

/** More files than this may match a pattern's literals: the index doesn't narrow it enough to help. */
export const MAX_CANDIDATES = 5_000;
/** The candidate query's longest run; past it, a plain search. */
const CANDIDATES_TIMEOUT_MS = 2_000;
/** A path in the index is cut to 2,000 characters (search-index.service.ts, MAX_TITLE_CHARS). */
const MAX_PREFIX_CHARS = 1_900;
/** What the trigram index covers (the migration's `idx_search_documents_grep`). */
const GREP_TEXT = `(d.grep_before || d.body || d.grep_after)`;
/** Postgres: canceled by statement_timeout. */
const QUERY_CANCELED = '57014';

/**
 * How grep_files used the index (contracts/search.md, "grep_files and the index"):
 * - `used`: only the files the index can't rule out, and those changed since it last caught up;
 * - `no-literal`: the pattern has no literal of three letters or digits to look up;
 * - `too-many`: more than MAX_CANDIDATES files hold its literals;
 * - `not-ready`: the workspace's index isn't built yet, or is too far behind;
 * - `file`: `path` is one file, read as it is.
 * Everything but `used` searches every file in order, with the plain search's limits.
 */
export type GrepIndexUse = 'used' | 'no-literal' | 'too-many' | 'not-ready' | 'file';

/** `POST /v1/grep`'s answer (contracts/storage-api.yaml, GrepResult). */
export interface StorageGrep {
  matches: Array<{ nodeId: string; path: string; line: number; column: number; text: string }>;
  filesSearched: number;
  filesSkipped: number;
  bytesSearched: number;
  truncated: boolean;
  stoppedBy: string | null;
  mode?: 'scan' | 'candidates';
}

interface StoragePlan {
  query: GrepQuery;
  foldersMoved: boolean;
}

export interface GrepRequest {
  workspaceId: string;
  /** The person's (or run's) storage token: the search sees what it reads. */
  token: string;
  /** The folder or file `path` names; null for every team folder. */
  under: StorageNode | null;
  pattern: string;
  ignoreCase: boolean;
  maxMatches: number;
}

/** The roots a storage token reads; null for every root. */
export function readableRoots(token: string): string[] | null {
  const roots = (decodeJwt(token).payload.roots ?? {}) as RootGrants;
  if (roots['*']?.includes('read')) return null;
  return Object.entries(roots)
    .filter(([id, actions]) => id !== '*' && Array.isArray(actions) && actions.includes('read'))
    .map(([id]) => id);
}

/**
 * grep_files with the trigram index (contracts/search.md, "grep_files and the index"): storage
 * says what literals a match must contain, the index finds the files that hold them, and storage
 * reads only those and every file changed since the index last caught up. The matches are those
 * of reading every file.
 */
@Injectable()
export class SearchGrepService {
  private readonly logger = new Logger(SearchGrepService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: SearchStorageService,
  ) {}

  async grep(request: GrepRequest): Promise<{ result: StorageGrep; index: GrepIndexUse }> {
    const { under, token } = request;
    if (under?.kind === 'file') return this.scan(request, 'file');
    const since = await this.watermark(request.workspaceId);
    if (since === null) return this.scan(request, 'not-ready');

    const readable = readableRoots(token);
    const roots = under ? [under.rootId] : readable;
    // Storage refuses a folder the token can't read, and a token that reads nothing.
    if ((under && readable && !readable.includes(under.rootId)) || (roots && roots.length === 0)) return this.scan(request, 'not-ready');

    let plan: StoragePlan;
    try {
      plan = await storageJson<StoragePlan>(this.storage.baseUrl, '/v1/grep/plan', {
        method: 'POST',
        token,
        json: { pattern: request.pattern, ignoreCase: request.ignoreCase, since },
        timeoutMs: 10_000,
      });
    } catch (error) {
      // A storage service without plans yet.
      if (error instanceof StorageError && error.status === 404) return this.scan(request, 'not-ready');
      throw error;
    }
    let query: IndexQuery;
    try {
      query = narrow(plan.query);
    } catch (error) {
      this.logger.warn(`grep: a plan this API can't read (${error instanceof Error ? error.message : String(error)})`);
      return this.scan(request, 'no-literal');
    }
    if (query.kind === 'all') return this.scan(request, 'no-literal');

    // Paths in the index are as they were when it read them: after a folder moved, look by root.
    const prefix = under && under.parentId !== null && !plan.foldersMoved ? cleanText(under.path, MAX_PREFIX_CHARS + 1) : null;
    const usablePrefix = prefix !== null && Array.from(prefix).length <= MAX_PREFIX_CHARS ? prefix : null;
    const candidates = await this.candidates(request.workspaceId, query, roots, usablePrefix);
    if (!candidates) return this.scan(request, 'too-many');

    const result = await this.storageGrep(request, { candidates, since });
    return { result, index: result.mode === 'scan' ? 'not-ready' : 'used' };
  }

  /**
   * Files the index can't rule out: rows whose text holds the query's literals, and rows grep
   * must read to know. Null when there are more than MAX_CANDIDATES, or the query runs too long.
   */
  async candidates(workspaceId: string, query: IndexQuery, roots: string[] | null, prefix: string | null): Promise<string[] | null> {
    const params: unknown[] = [workspaceId];
    const add = (value: unknown) => `$${params.push(value)}`;
    const filters = ['d.workspace_id = $1::uuid', 'd.node_id IS NOT NULL'];
    if (roots) filters.push(`d.root_id = ANY(${add(roots)}::uuid[])`);
    if (prefix) filters.push(`starts_with(d.path, ${add(`${prefix}/`)})`);
    const scope = filters.join(' AND ');
    // The scope's values come first; the literals' follow, for the second query only.
    const scopeParams = params.length;
    const unsure = `SELECT DISTINCT d.node_id FROM search_documents d
       WHERE ${scope} AND d.kind IN ('file', 'task') AND (d.grep_state IS NULL OR d.grep_state = 'check') LIMIT ${MAX_CANDIDATES + 1}`;
    // Parts, not files, so a pattern in many long files gives up a little early: finding out
    // costs a row read each, and a pattern that common reaches maxMatches soon without the index.
    const holds = query.kind === 'none' ? null : `SELECT d.node_id FROM search_documents d
       WHERE ${scope} AND d.grep_state = 'exact' AND ${toSql(query, GREP_TEXT, add)} LIMIT ${MAX_CANDIDATES + 1}`;
    try {
      return await this.dataSource.transaction(async (tx) => {
        await tx.query(`SET LOCAL statement_timeout = ${CANDIDATES_TIMEOUT_MS}`);
        const ids = new Set<string>();
        const unsureRows: Array<{ node_id: string }> = await tx.query(unsure, params.slice(0, scopeParams));
        for (const row of unsureRows) ids.add(row.node_id);
        if (holds) {
          const rows: Array<{ node_id: string }> = await tx.query(holds, params);
          if (rows.length > MAX_CANDIDATES) return null;
          for (const row of rows) ids.add(row.node_id);
        }
        return ids.size > MAX_CANDIDATES ? null : [...ids];
      });
    } catch (error) {
      if ((error as { driverError?: { code?: string }; code?: string }).driverError?.code === QUERY_CANCELED) return null;
      throw error;
    }
  }

  /** The workspace's watermark: null until a backfill with grep's columns has finished. */
  private async watermark(workspaceId: string): Promise<number | null> {
    const rows: Array<{ index_version: number; grep_seq: string | null }> = await this.dataSource.query(
      `SELECT index_version, grep_seq FROM search_state WHERE workspace_id = $1`,
      [workspaceId],
    );
    const row = rows[0];
    if (!row || row.index_version < GREP_FROM || row.grep_seq === null) return null;
    const seq = Number(row.grep_seq);
    return Number.isSafeInteger(seq) ? seq : null;
  }

  /** Every file, in order, with the plain search's limits. */
  private async scan(request: GrepRequest, index: GrepIndexUse): Promise<{ result: StorageGrep; index: GrepIndexUse }> {
    return { result: await this.storageGrep(request, {}), index };
  }

  private storageGrep(request: GrepRequest, narrowed: { candidates?: string[]; since?: number }): Promise<StorageGrep> {
    return storageJson<StorageGrep>(this.storage.baseUrl, '/v1/grep', {
      method: 'POST',
      token: request.token,
      json: {
        ...(request.under ? { under: request.under.id } : {}),
        pattern: request.pattern,
        ignoreCase: request.ignoreCase,
        maxMatches: request.maxMatches,
        ...narrowed,
      },
      timeoutMs: 30_000,
    });
  }
}

