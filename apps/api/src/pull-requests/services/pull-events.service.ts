import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { type AskWhen, MergeStatesService } from '../../github/services/merge-states.service.js';
import { mergeParts, type PullPart } from '../lib/pull-parts.js';
import { pullSignals } from '../lib/pull-signals.js';
import { PullRecordsService, sha256 } from './pull-records.service.js';
import { PullGithubService } from './pull-github.service.js';

/** At most one event per pull request this often. */
const EVERY_MS = 2_000;

/**
 * `github.pull.updated` (contracts/pull-request-review.md, "Events and caching"): `{ workspaceId,
 * mountId, number, parts }` to whoever can read the mount's folder, at most once per pull request
 * every 2 seconds, its parts merged; and what every instance keeps of the pull request dropped.
 */
@Injectable()
export class PullEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PullEventsService.name);
  private readonly pending = new Map<string, { workspaceId: string; mountId: string; number: number; parts: PullPart[]; timer: NodeJS.Timeout | null; last: number }>();
  private unsubscribe: (() => void) | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hub: MeEventsHub,
    private readonly github: PullGithubService,
    private readonly records: PullRecordsService,
    private readonly mergeStates: MergeStatesService,
  ) {}

  onModuleInit(): void {
    // GitHub's webhooks (github-webhooks.service.ts) say which pull requests changed.
    this.unsubscribe = pullSignals.on(async (signal) => {
      if (signal.body) await this.bodyEdited(signal.mountId, signal.number, signal.body.text);
      await this.changed(signal);
    });
    // GitHub said whether one merges (contracts/github.md, "Ready to merge"). Not `changed`: that would have it asked again.
    this.mergeStates.tellWith((pull) => this.send({ ...pull, parts: ['merge'] }));
  }

  /** A description Otterflo didn't write was written on GitHub. */
  private async bodyEdited(mountId: string, number: number, text: string): Promise<void> {
    const row = await this.records.bodyRow(mountId, number);
    if (row?.bodySha256 && row.bodySha256 === sha256(text)) return;
    await this.records.setBodyBy({ mountId, number, source: 'github', userId: null, runId: null, body: text });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    for (const entry of this.pending.values()) if (entry.timer) clearTimeout(entry.timer);
    this.pending.clear();
  }

  /**
   * The pull request changed in these parts: its caches drop now, its event goes within 2 seconds.
   * Whether it merges isn't known from then on, before anyone reads it again. An open thread can be
   * what keeps it from merging, too.
   */
  async changed(input: { workspaceId: string; mountId: string; repo: string; number: number; parts: readonly PullPart[]; ask?: AskWhen }): Promise<void> {
    const { workspaceId, mountId, repo, number, parts, ask = parts.includes('header') ? 'later' : 'soon' } = input;
    const known =
      (parts.includes('merge') || parts.includes('threads')) &&
      (await this.mergeStates.changed({ workspaceId, mountId, repo, number }, ask).catch((error: unknown) => {
        this.logger.warn(`Whether ${repo}#${number} merges: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }));
    await this.send({ workspaceId, mountId, repo, number, parts: known ? mergeParts(parts, ['merge']) : parts });
  }

  private async send(input: { workspaceId: string; mountId: string; repo: string; number: number; parts: readonly PullPart[] }): Promise<void> {
    await this.github.changed(input.repo, input.number, { list: input.parts.includes('header') });
    if (!input.parts.length) return;
    const key = `${input.mountId}#${input.number}`;
    const now = Date.now();
    const entry = this.pending.get(key) ?? { workspaceId: input.workspaceId, mountId: input.mountId, number: input.number, parts: [], timer: null, last: 0 };
    entry.parts = mergeParts(entry.parts, input.parts);
    this.pending.set(key, entry);
    if (entry.timer) return;
    const wait = Math.max(0, entry.last + EVERY_MS - now);
    if (wait === 0) {
      await this.flush(key);
      return;
    }
    entry.timer = setTimeout(() => void this.flush(key), wait);
    entry.timer.unref?.();
  }

  private async flush(key: string): Promise<void> {
    const entry = this.pending.get(key);
    if (!entry || !entry.parts.length) return;
    const parts = entry.parts;
    entry.parts = [];
    entry.timer = null;
    entry.last = Date.now();
    try {
      const people = await this.folderPeople(entry.workspaceId, entry.mountId);
      const data = { workspaceId: entry.workspaceId, mountId: entry.mountId, number: entry.number, parts };
      await this.hub.publish('github.pull.updated', people.map((userId) => ({ userId, data })));
    } catch (error) {
      this.logger.warn(`github.pull.updated for #${entry.number}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Whoever reads the repo's team folder. */
  private async folderPeople(workspaceId: string, mountId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT m."user_id" FROM "workspace_members" m JOIN "repo_mounts" r ON r."id" = $2 AND r."workspace_id" = m."workspace_id" JOIN "teams" t ON t."id" = r."team_id"
       WHERE m."workspace_id" = $1
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, mountId],
    );
    return rows.map((row) => row.user_id);
  }
}
