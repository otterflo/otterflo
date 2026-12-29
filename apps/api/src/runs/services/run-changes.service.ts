import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageVersion } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { User } from '../../users/entities/user.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { Run } from '../entities/run.entity.js';
import { lineChanges, textOf } from '../lib/line-diff.js';
import type { RunFileChange, RunFileChanges } from '../lib/run-types.js';
import { type RunEndedEvent, RunHooks } from './run-hooks.js';

/** Files counted per run; the rest are listed as not counted. */
const MAX_FILES = 200;
/** A version larger than this is never read; its lines aren't counted. */
const MAX_COMPARE_BYTES = 1024 * 1024;
/** For a version without a run id: how far it may fall outside the run's start and end and still count as the run's. */
const SLACK_MS = 60_000;

/**
 * Counts what a run changed in each file once it ends (`Run.fileChanges`): the run's versions of
 * each changed path (savedByRun), and the lines added and removed from the version before the
 * run's first save to its last. The Inbox's review rows show them ("Kept 2 of 3 files", "+12 −3").
 * Runs as a run-ended listener: at least once, so it does nothing for a run already counted, and
 * throws only while the storage service is down.
 */
@Injectable()
export class RunChangesService implements OnModuleInit {
  private readonly logger = new Logger(RunChangesService.name);

  constructor(
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly hooks: RunHooks,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  onModuleInit(): void {
    this.hooks.add((event) => this.ended(event));
  }

  private async ended(event: RunEndedEvent): Promise<void> {
    if (!event.changedFiles.length) return;
    try {
      await this.count(event.runId);
    } catch (error) {
      // The storage service is down for a moment: the hooks are called again later.
      if (error instanceof StorageError && error.unavailable) throw error;
      this.logger.warn(`Could not count the changes of run ${event.runId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Counts a run's changes and stores them, unless they are counted already. */
  async count(runId: string): Promise<RunFileChanges | null> {
    const run = await this.runs.findOneBy({ id: runId });
    if (!run || !run.finishedAt || !run.changedFiles.length) return null;
    if (run.fileChanges) return run.fileChanges;
    const changes = await this.measure(run);
    await this.runs.update({ id: run.id }, { fileChanges: changes });
    return changes;
  }

  private async measure(run: Run): Promise<RunFileChanges> {
    const paths = run.changedFiles.slice(0, MAX_FILES);
    const empty = (missing: string[]): RunFileChanges => ({ files: [], missing, added: 0, removed: 0, countedAt: new Date().toISOString() });
    const user = await this.users.findOneBy({ id: run.startedBy });
    if (!user || !(await this.access.isMember(run.workspaceId, run.startedBy))) return empty(run.changedFiles);
    // The files as the person reads them now, the way they review them.
    const actor: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: run.workspaceId };
    const { token } = await this.storageAccess.issue(actor, run.workspaceId);
    const session = this.storage.withToken(token);
    const files: RunFileChange[] = [];
    const missing: string[] = run.changedFiles.slice(MAX_FILES);
    for (const path of paths) {
      const file = await this.measureFile(session, run, path);
      if (file) files.push(file);
      else missing.push(path);
    }
    const { cursor } = await session.list({ depth: 1, limit: 1 });
    return {
      files,
      missing,
      ...(missing.length ? { missingIds: await this.idsAt(run, missing) } : {}),
      added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
      removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0),
      countedAt: new Date().toISOString(),
      cursor: Number(cursor),
    };
  }

  /** The files the activity log saw at these paths since the run started, by path: one that moved away meanwhile is found by its ID later. */
  private async idsAt(run: Run, paths: string[]): Promise<Record<string, string>> {
    const rows = (await this.runs.query(
      `SELECT DISTINCT ON ("event" ->> 'path') "event" ->> 'path' AS "path", "event" ->> 'nodeId' AS "node_id" FROM "activity"
       WHERE "workspace_id" = $1 AND "received_at" >= $2 AND "event" ->> 'nodeKind' = 'file' AND "event" ->> 'path' = ANY($3::text[])
       ORDER BY "event" ->> 'path', "seq" DESC`,
      [run.workspaceId, new Date((run.startedAt ?? run.createdAt).getTime() - SLACK_MS), paths],
    )) as Array<{ path: string; node_id: string }>;
    return Object.fromEntries(rows.map((row) => [row.path, row.node_id]));
  }

  /** One changed path: the run's versions of it, and the lines they changed. Null when it can't be found. */
  private async measureFile(session: StorageSession, run: Run, path: string): Promise<RunFileChange | null> {
    const node = await session.resolve(path).catch(notFoundAsNull);
    if (!node || node.kind !== 'file') return null;
    const versions = (await session.versions(node.id).catch(notFoundAsNull)) ?? [];
    const ours = versions.filter((version) => savedByRun(run, version)).sort((a, b) => a.version - b.version);
    if (!ours.length) return null;
    const version = ours.at(-1)!.version;
    const baseVersion = ours[0]!.version - 1;
    const [before, after] = await Promise.all([
      baseVersion > 0 ? this.text(session, node.id, baseVersion) : Promise.resolve(''),
      this.text(session, node.id, version),
    ]);
    const lines = before !== null && after !== null ? lineChanges(before, after) : null;
    return { path, nodeId: node.id, version, baseVersion, added: lines?.added ?? null, removed: lines?.removed ?? null };
  }

  /** A version's text, or null when it isn't text or is too large to compare. */
  private async text(session: StorageSession, nodeId: string, version: number): Promise<string | null> {
    try {
      const content = await session.readContent(nodeId, version, { maxBytes: MAX_COMPARE_BYTES });
      return textOf(content.bytes);
    } catch (error) {
      if (error instanceof FileTooLargeError) return null;
      if (error instanceof StorageError && !error.unavailable) return null;
      throw error;
    }
  }
}

/**
 * Whether the run saved a version. A version saved with a run's storage token names its run
 * (`createdBy.runId`, from the token's `run` claim), and is this run's exactly when it names this
 * run. One without a run id (saved before runs were recorded, or with a token minted before) is
 * the run's when its agent saved it for its person while the run went, give or take a minute.
 */
export function savedByRun(run: Pick<Run, 'id' | 'startedBy' | 'agent' | 'createdAt' | 'startedAt' | 'finishedAt'>, version: StorageVersion): boolean {
  const by = version.createdBy;
  if (by?.runId) return by.runId === run.id;
  if (by?.userId !== run.startedBy || by.agent?.id !== run.agent.id) return false;
  const at = new Date(version.createdAt).getTime();
  const from = (run.startedAt ?? run.createdAt).getTime() - SLACK_MS;
  const to = (run.finishedAt ?? new Date()).getTime() + SLACK_MS;
  return at >= from && at <= to;
}

/** A node or version that is gone (or that the person can no longer see) reads as null. */
function notFoundAsNull(error: unknown): null {
  if (error instanceof StorageError && !error.unavailable && (error.status === 404 || error.status === 403)) return null;
  throw error;
}
