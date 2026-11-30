import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { RepoMount } from '../entities/repo-mount.entity.js';
import { isBinary, textOf } from '../lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubProvider, readsOf } from '../lib/github-provider.js';
import { autoSummary, mainLanguages, README_BYTES, readmeExcerpt, readmeOf } from '../lib/repo-info.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/** What a refresh read. */
export type RepoInfoOutcome = 'read' | 'not_connected' | 'failed';

/**
 * What agents and the map say about a mounted repo (contracts/github.md, "Repo info"): GitHub's
 * description, its main languages, its README's first lines, and the automatic summary, kept on the
 * mount. Read when a repo is mounted, on refresh, on a push to its default branch, and the first
 * time the map shows a mount never read. A summary set by hand is never changed here.
 */
@Injectable()
export class RepoInfoService {
  private readonly logger = new Logger(RepoInfoService.name);
  /** Mounts being read now: one refresh at a time each. */
  private readonly running = new Map<string, Promise<RepoInfoOutcome>>();

  constructor(
    @InjectRepository(RepoMount) private readonly mounts: Repository<RepoMount>,
    private readonly installations: GithubInstallationsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
  ) {}

  /** Reads the repo's info from GitHub now; what was kept stays when it can't. */
  refresh(mountId: string): Promise<RepoInfoOutcome> {
    const running = this.running.get(mountId);
    if (running) return running;
    const work = this.read(mountId).finally(() => this.running.delete(mountId));
    this.running.set(mountId, work);
    return work;
  }

  /** The same in the background: the caller never waits or fails for it. */
  refreshSoon(mountId: string): void {
    void this.refresh(mountId).catch((error: unknown) => this.logger.warn(`Repo info of mount ${mountId}: ${String(error)}`));
  }

  private async read(mountId: string): Promise<RepoInfoOutcome> {
    const mount = await this.mounts.findOneBy({ id: mountId });
    if (!mount) return 'failed';
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!(await this.provider.isConfigured()) || !this.installations.connected(installation, mount.installationId)) return 'not_connected';
    const link = linkOf(installation!);
    try {
      const info = await this.provider.repository(link, mount.repo);
      const bytes = this.provider.languages ? await this.provider.languages(link, mount.repo).catch(() => null) : null;
      const readme = await this.readme(link, mount.repo, mount.defaultBranch);
      const summary = mount.summarySource === 'manual' ? { summary: mount.summary, summarySource: 'manual' as const } : this.automatic(info.description ?? null, readme?.text ?? null);
      await this.mounts.update(
        { id: mount.id },
        {
          description: info.description?.trim() || null,
          languages: mainLanguages(bytes, info.language ?? null),
          readme: readme ? { file: readme.file, lines: readmeExcerpt(readme.text) } : null,
          ...summary,
          infoAt: new Date(),
        },
      );
      return 'read';
    } catch (error) {
      this.logger.warn(`${mount.repo}: its info wasn't read from GitHub now (${error instanceof Error ? error.message : String(error)}); what was kept stays.`);
      return 'failed';
    }
  }

  /** The summary Otterflo fills: GitHub's description, else the README's first paragraph. */
  automatic(description: string | null, readme: string | null): { summary: string | null; summarySource: 'auto' | null } {
    const summary = autoSummary(description, readme);
    return { summary, summarySource: summary ? 'auto' : null };
  }

  /** The top-level README on the default branch as text, or null when it has none (or it isn't text). */
  private async readme(link: ReturnType<typeof linkOf>, repo: string, branch: string): Promise<{ file: string; text: string } | null> {
    const reads = readsOf(this.provider);
    if (!reads) return null;
    const sha = await reads.commitOf(link, repo, branch);
    const file = readmeOf(await reads.folder(link, repo, sha, ''));
    if (!file) return null;
    const read = await reads.file(link, repo, sha, file, README_BYTES);
    if (isBinary(read.bytes)) return null;
    return { file, text: textOf(read.bytes, read.truncated) };
  }
}
