import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubProvider, mergesOf, ProviderError } from '../lib/github-provider.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { pullSince } from '../lib/shared-pull.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { GithubWatchService } from './github-watch.service.js';

/** After a push to a base branch, its watched pull requests are read at these delays (ms) while GitHub works out whether they merge. */
export const CONFLICT_READ_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000, 120_000];

/** At most this many watched pull requests are read for one push to their base. */
export const CONFLICT_PULLS_PER_PUSH = 20;

/**
 * Conflicts with the base of a watched pull request (contracts/github.md, "Watching a pull
 * request"). GitHub rarely says `mergeable: false` in a pull request's own webhook, and works
 * mergeability out lazily after its base moves, so when a `push` lands on the base branch of
 * watched open pull requests in a repo, each is read again (`GET …/pulls/{number}`) after 5
 * seconds, and again after 15 and 45 seconds and 2 minutes while GitHub says `unknown`; one it
 * calls `dirty` wakes its conversation with a conflict, once per head and base commit. The reads
 * wait in this API instance's memory: a restart drops them, and the next push to the base reads
 * again.
 */
@Injectable()
export class GithubConflictsService implements OnModuleDestroy {
  private readonly logger = new Logger(GithubConflictsService.name);
  private readonly timers = new Set<NodeJS.Timeout>();
  /** The delays between reads; tests shorten them. */
  delays: readonly number[] = CONFLICT_READ_DELAYS_MS;

  constructor(
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly watch: GithubWatchService,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  /**
   * A push moved `baseBranch` of a mount to `baseSha`: its watched open pull requests are read
   * soon, of many the ones changed last, as for whether they merge. Returns how many will be.
   */
  async baseMoved(mount: Pick<MountEntry, 'id'>, baseBranch: string, baseSha: string): Promise<number> {
    if (!mergesOf(this.provider)) return 0;
    const rows = await this.branches.find({
      where: { mountId: mount.id, baseBranch, watch: true, prState: 'open' },
      select: { id: true, prNumber: true },
      order: { updatedAt: 'DESC' },
      take: CONFLICT_PULLS_PER_PUSH,
    });
    const ids = rows.filter((row) => row.prNumber !== null).map((row) => row.id);
    if (ids.length) this.later(ids, baseSha, 0);
    return ids.length;
  }

  private later(ids: string[], baseSha: string, attempt: number): void {
    const delay = this.delays[attempt];
    if (delay === undefined) return;
    const since = Date.now();
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.read(ids, baseSha, attempt, since).catch((error: unknown) => this.logger.warn(`Conflict reads failed: ${error instanceof Error ? error.message : String(error)}`));
    }, delay);
    timer.unref?.();
    this.timers.add(timer);
  }

  /**
   * Reads each pull request once: `dirty` notes a conflict, `unknown` (or GitHub out of reach)
   * reads it again after the next delay, anything else is done. Returns the ids read again later.
   * One read since `since` already for whether it merges (MergeStatesService) isn't read again.
   */
  async read(ids: readonly string[], baseSha: string, attempt: number, since = Date.now()): Promise<string[]> {
    const merges = mergesOf(this.provider);
    if (!merges) return [];
    const again: string[] = [];
    for (const id of ids) {
      const row = await this.branches.findOne({ where: { id }, relations: { mount: true } });
      if (!row?.mount || !row.watch || row.prState !== 'open' || row.prNumber === null) continue;
      const installation = await this.installations.forWorkspace(row.workspaceId);
      if (!this.installations.connected(installation, row.mount.installationId)) continue;
      let pull;
      try {
        pull = await pullSince(merges, linkOf(installation!), row.mount.repo, row.prNumber, since);
      } catch (error) {
        if (error instanceof ProviderError && error.transient) again.push(id);
        continue;
      }
      if (pull.mergeableState === 'dirty') await this.noteConflict(row, pull.headSha, baseSha, pull.baseRef);
      else if (!pull.mergeableState || pull.mergeableState === 'unknown') again.push(id);
    }
    if (again.length) this.later(again, baseSha, attempt + 1);
    return again;
  }

  /** A conflict with the base: the watched branch's conversation hears of it, once per head and base commit. True when noted. */
  async noteConflict(row: Pick<GithubTaskBranch, 'id' | 'watch' | 'watchConflict'>, headSha: string | null, baseSha: string, baseBranch: string): Promise<boolean> {
    const key = `${headSha ?? ''}:${baseSha}`;
    if (!row.watch || row.watchConflict === key) return false;
    await this.branches.update({ id: row.id }, { watchConflict: key });
    return this.watch.note(row.id, [{ kind: 'conflict', at: new Date().toISOString(), baseBranch, headSha }]);
  }
}
