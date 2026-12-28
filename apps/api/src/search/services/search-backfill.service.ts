import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { BackgroundPass } from '../../common/lib/background-pass.js';
import { isUuid } from '../../common/lib/ids.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { SearchFilesService } from './search-files.service.js';
import { SearchIndexService } from './search-index.service.js';

/**
 * The index format. A workspace backfilled with an older one is backfilled again when the API
 * starts: bump it when what is indexed, or how, changes. Format 5 reads no file anew: until it, the
 * files of a folder that went into someone's Private stayed in the index, and its backfill takes
 * those out.
 */
export const INDEX_VERSION = 5;
/** The first format with the text of PDFs and Office files (contracts/documents.md, "Search"). */
const DOCUMENTS_FROM = 2;
/**
 * The first format with grep's columns and watermark (contracts/search.md, "grep_files and the
 * index"): grep_files narrows its search with the index once a workspace is backfilled with it.
 */
export const GREP_FROM = 3;
/** The first format with task runs' summaries, the kind `run` (contracts/memory.md, "recall"). */
export const RUNS_FROM = 4;
/** A backfill holds its workspace this long, and renews the lease while it works. */
const LEASE = "interval '10 minutes'";
const RENEW_EVERY_MS = 60_000;
/** After a failed backfill, its workspace waits this long before the next try. */
const RETRY_AFTER = "interval '1 minute'";
/** The first boot pass waits this long, so the API is up before it reads anything. */
const START_DELAY_MS = 3_000;
/** Postgres: relation does not exist. */
const UNDEFINED_TABLE = '42P01';

export interface BackfillResult {
  files: number;
  failed: number;
  removed: number;
  messages: number;
  comments: number;
  chats: number;
  runs: number;
}

/**
 * Backfills the search index (contracts/search.md, "Backfill"): every workspace the index hasn't
 * seen with INDEX_VERSION, once, when the API starts, and any workspace on demand (reindex). A
 * workspace's backfill takes a lease in `search_state`, so API instances never run it twice at
 * once. One that failed or is held is looked at again later. It is idempotent: everything is
 * written as it is now, and rows nothing wrote since the backfill started are the only ones it
 * removes. Also indexes agents' messages as their runs end.
 */
@Injectable()
export class SearchBackfillService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SearchBackfillService.name);
  private running = true;
  private readonly pass = new BackgroundPass(
    async () => {
      await this.backfillPending();
      return !(await this.isPending());
    },
    (error) => this.logger.warn(`Search backfill: ${error instanceof Error ? error.message : String(error)}`),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly files: SearchFilesService,
    private readonly index: SearchIndexService,
    runs: RunsService,
  ) {
    // An agent's messages are indexed when its run ends (at least once; repeating is harmless),
    // and a task run's summary (contracts/memory.md, "recall").
    runs.onRunEnded(async (event) => {
      if (event.kind === 'task' && isUuid(event.runId)) {
        await this.index.indexRuns({ ids: [event.runId] }).catch((error: unknown) => {
          if ((error as { driverError?: { code?: string } } | null)?.driverError?.code !== UNDEFINED_TABLE) throw error;
        });
        return;
      }
      if (event.kind !== 'chat' || !isUuid(event.runId)) return;
      try {
        for (let after: string | null = null; ; ) {
          const page = await this.index.indexMessages({ runId: event.runId, after });
          if (!page.last || page.read === 0) break;
          after = page.last;
        }
      } catch (error) {
        // Before the search migration has run, every try would fail, and the run's other
        // listeners would be called again with it: the first backfill indexes them instead.
        if ((error as { driverError?: { code?: string } } | null)?.driverError?.code !== UNDEFINED_TABLE) throw error;
        this.logger.warn(`Search: run ${event.runId}'s messages wait for the search tables (run the migrations).`);
      }
    });
  }

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' && process.env.SEARCH_BACKFILL_ON_BOOT !== 'true') return;
    this.pass.start(START_DELAY_MS);
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    await this.pass.stop();
  }

  /** Backfills every workspace not indexed with INDEX_VERSION yet, one at a time. */
  async backfillPending(): Promise<number> {
    let done = 0;
    const tried = new Set<string>();
    while (this.running) {
      const workspaceId = await this.claim(null, tried);
      if (!workspaceId) break;
      tried.add(workspaceId);
      if (await this.runClaimed(workspaceId, false)) done++;
    }
    return done;
  }

  /** Whether a workspace still needs its backfill: it failed, or another API instance is at it. */
  private async isPending(): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM workspaces w LEFT JOIN search_state s ON s.workspace_id = w.id WHERE s.workspace_id IS NULL OR s.index_version < $1 LIMIT 1`,
      [INDEX_VERSION],
    );
    return rows.length > 0;
  }

  /**
   * Rebuilds one workspace's index in the background, reading everything again. False when a
   * backfill of it is going on already (it carries on).
   */
  reindex(workspaceId: string): Promise<boolean> {
    return this.claim(workspaceId).then((claimed) => {
      if (!claimed) return false;
      void this.runClaimed(workspaceId, true);
      return true;
    });
  }

  /** Backfills one workspace now and waits for it (tests and tools). Null when another backfill holds it. */
  async backfill(workspaceId: string, options: { force?: boolean } = {}): Promise<BackfillResult | null> {
    if (!(await this.claim(workspaceId))) return null;
    return this.run(workspaceId, options.force ?? false);
  }

  /**
   * Takes the lease of `workspaceId`, or of the oldest workspace that needs a backfill (not in
   * `skip`). Null when it is held, or nothing needs one.
   */
  private async claim(workspaceId: string | null, skip: ReadonlySet<string> = new Set()): Promise<string | null> {
    const rows: Array<{ workspace_id: string }> = await this.dataSource.query(
      `INSERT INTO search_state (workspace_id, lease_until)
       SELECT w.id, now() + ${LEASE} FROM workspaces w
       LEFT JOIN search_state s ON s.workspace_id = w.id
       WHERE ($1::uuid IS NULL OR w.id = $1::uuid)
         AND ($1::uuid IS NOT NULL OR s.workspace_id IS NULL OR s.index_version < $2)
         AND (s.lease_until IS NULL OR s.lease_until < now())
         AND NOT (w.id = ANY($3::uuid[]))
       ORDER BY w.created_at, w.id LIMIT 1
       ON CONFLICT (workspace_id) DO UPDATE SET lease_until = EXCLUDED.lease_until, updated_at = now()
         WHERE search_state.lease_until IS NULL OR search_state.lease_until < now()
       RETURNING workspace_id`,
      [workspaceId, INDEX_VERSION, [...skip]],
    );
    return rows[0]?.workspace_id ?? null;
  }

  /** Runs a claimed backfill; false when it failed (logged, and tried again later). */
  private async runClaimed(workspaceId: string, force: boolean): Promise<boolean> {
    try {
      await this.run(workspaceId, force);
      return true;
    } catch (error) {
      this.logger.warn(`Search backfill of workspace ${workspaceId} failed: ${error instanceof Error ? error.message : String(error)}`);
      await this.dataSource
        .query(`UPDATE search_state SET lease_until = now() + ${RETRY_AFTER}, updated_at = now() WHERE workspace_id = $1`, [workspaceId])
        .catch(() => undefined);
      return false;
    }
  }

  /** The backfill itself, holding the lease. */
  private async run(workspaceId: string, force: boolean): Promise<BackfillResult> {
    const renew = setInterval(() => {
      void this.dataSource
        .query(`UPDATE search_state SET lease_until = now() + ${LEASE}, updated_at = now() WHERE workspace_id = $1`, [workspaceId])
        .catch(() => undefined);
    }, RENEW_EVERY_MS);
    try {
      // The database's clock, like the rows' `indexed_at`.
      const [{ now: startedAt }] = (await this.dataSource.query(`SELECT now() AS now`)) as [{ now: Date }];
      const [state] = (await this.dataSource.query(`SELECT index_version FROM search_state WHERE workspace_id = $1`, [workspaceId])) as Array<{ index_version: number }>;
      const rereadDocuments = (state?.index_version ?? 0) < DOCUMENTS_FROM;
      const files = await this.files.backfill(workspaceId, { force, startedAt, rereadDocuments });

      const chats: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM chats WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY id`, [workspaceId]);
      for (const chat of chats) await this.index.indexChat(chat.id);
      let messages = 0;
      for (let after: string | null = null; this.running; ) {
        const page = await this.index.indexMessages({ workspaceId, after, missingOnly: !force });
        messages += page.read;
        if (!page.last) break;
        after = page.last;
      }
      let comments = 0;
      for (let after: string | null = null; this.running; ) {
        const page = await this.index.indexComments({ workspaceId, after, missingOnly: !force });
        comments += page.read;
        if (!page.last) break;
        after = page.last;
      }

      let runs = 0;
      for (let after: string | null = null; this.running; ) {
        const page = await this.index.indexRuns({ workspaceId, after, missingOnly: !force && (state?.index_version ?? 0) >= RUNS_FROM });
        runs += page.read;
        if (!page.last) break;
        after = page.last;
      }

      // Stopped part way (the API is shutting down): the workspace isn't done, and is tried again.
      if (!this.running) throw new Error('The API stopped before the backfill finished.');
      await this.dataSource.query(
        `UPDATE search_state SET index_version = $2, backfilled_at = now(), lease_until = NULL, updated_at = now() WHERE workspace_id = $1`,
        [workspaceId, INDEX_VERSION],
      );
      // Every file is indexed as it was at the tree's cursor or later.
      await this.index.grepFloor(workspaceId, files.cursor, 'finish');
      const result = { ...files, chats: chats.length, messages, comments, runs };
      this.logger.log(
        `Search backfill of workspace ${workspaceId}: ${result.files} files (${result.failed} failed, ${result.removed} removed), ` +
          `${result.chats} chats, ${messages} messages, ${comments} comments`,
      );
      return result;
    } finally {
      clearInterval(renew);
    }
  }
}
