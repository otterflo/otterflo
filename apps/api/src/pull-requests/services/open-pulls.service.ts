import { Inject, Injectable } from '@nestjs/common';
import { eachAtMost } from '../../github/lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, type GithubReads, ProviderError, type PullDetails, readsOf } from '../../github/lib/github-provider.js';
import type { MountEntry } from '../../github/lib/mount-entries.js';
import { FRESH_MS } from '../../github/lib/rest-cache.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { OPEN_PULLS, type OpenPulls, type UnreadReason } from '../lib/code-changes.js';
import { listTrouble } from '../lib/pull-list-trouble.js';

/** Repos read at once for one look. */
const REPOS_AT_ONCE = 8;
/** A repo that couldn't be read is left alone this long (ms). */
const FAILED_MS = 5_000;
/** The list from before stands in for one that can't be read now, up to this old (ms). */
const OLDEST_MS = 60 * 60_000;
/** Repos kept per API instance. */
const KEPT_REPOS = 500;

/** What is kept of one repo. */
interface Kept {
  pulls: PullDetails[] | null;
  /** When GitHub was asked for them (ms). */
  readAt: number;
  /** Until when they are used without asking again: 0 once a pull request changed. */
  freshUntil: number;
  /** The read going on, which everyone who looks shares. */
  reading: Reading | null;
  failed: { reason: UnreadReason; until: number } | null;
}

interface Reading {
  since: number;
  /** The list, or why there is none. Never rejects. */
  answer: Promise<PullDetails[] | UnreadReason>;
}

/**
 * Each repo's open pull requests for the changes across repos (contracts/github.md, "Changes across
 * repos"): GitHub's list, one request a repo however many people look, used for 15 seconds, then
 * asked again with its ETag. It is dropped everywhere when a pull request of the repo opens, closes
 * or changes (PullGithubService). Kept in memory, per API instance.
 */
@Injectable()
export class OpenPullsService {
  private readonly kept = new Map<string, Kept>();
  /** How long a look waits for one repo, and for all of them (ms): what comes later is there for the next look. Tests shorten them. */
  waits = { one: 1_500, all: 4_000 };

  constructor(
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
  ) {}

  /** Each mount's list, by its id. One that doesn't answer in time has the list from before, if any, and why. */
  async of(workspaceId: string, mounts: readonly MountEntry[]): Promise<Map<string, OpenPulls>> {
    const reads = (await this.provider.isConfigured()) ? readsOf(this.provider) : null;
    const installation = reads ? await this.installations.forWorkspace(workspaceId) : null;
    const until = Date.now() + this.waits.all;
    const lists = await eachAtMost(mounts, REPOS_AT_ONCE, async (mount): Promise<OpenPulls> => {
      if (!reads || mount.removedFromApp || !this.installations.connected(installation, mount.installationId)) return { pulls: null, readAt: 0, unread: 'disconnected' };
      return this.list(reads, linkOf(installation!), mount.repo, until);
    });
    return new Map(mounts.map((mount, index) => [mount.id, lists[index]!]));
  }

  /** A pull request of the repo opened, closed or changed: the next look asks GitHub, whatever is being read now. */
  changed(repo: string): void {
    for (const [key, kept] of this.kept) if (key.endsWith(` ${repo.toLowerCase()}`)) Object.assign(kept, { freshUntil: 0, reading: null, failed: null });
  }

  private async list(reads: GithubReads, link: GithubLink, repo: string, until: number): Promise<OpenPulls> {
    const kept = this.keptOf(link, repo);
    const now = Date.now();
    if (kept.pulls && now < kept.freshUntil) return { pulls: kept.pulls, readAt: kept.readAt, unread: null };
    // A repo Otterflo can't get to any more has no list: what was in it isn't known, and may not be this workspace's to see.
    const fromBefore = (unread: UnreadReason): OpenPulls =>
      unread !== 'disconnected' && now - kept.readAt < OLDEST_MS ? { pulls: kept.pulls, readAt: kept.readAt, unread } : { pulls: null, readAt: 0, unread };
    if (kept.failed && now < kept.failed.until) return fromBefore(kept.failed.reason);
    if (!kept.reading && now >= until) return fromBefore('unreachable');
    const reading = (kept.reading ??= this.read(reads, link, repo, kept));
    // Whoever joins a read that already hangs doesn't wait for it all over again.
    const answer = await within(reading.answer, Math.min(reading.since + this.waits.one, until) - now);
    if (answer === null) return fromBefore('unreachable');
    return typeof answer === 'string' ? fromBefore(answer) : { pulls: answer, readAt: reading.since, unread: null };
  }

  private read(reads: GithubReads, link: GithubLink, repo: string, kept: Kept): Reading {
    const since = Date.now();
    const reading: Reading = {
      since,
      answer: reads.listPulls(link, repo, 'open', OPEN_PULLS, { now: true }).then(
        (pulls) => {
          // One that something changed under isn't kept.
          if (kept.reading === reading) Object.assign(kept, { pulls, readAt: since, freshUntil: since + FRESH_MS, reading: null, failed: null });
          return pulls;
        },
        (error: unknown) => {
          const reason = whyUnread(error);
          if (kept.reading === reading) Object.assign(kept, { reading: null, failed: { reason, until: Date.now() + FAILED_MS } });
          return reason;
        },
      ),
    };
    return reading;
  }

  /** By installation too: a repo's list is only for the workspace whose link reads it. */
  private keptOf(link: GithubLink, repo: string): Kept {
    const key = `${link.installationId} ${repo.toLowerCase()}`;
    let kept = this.kept.get(key);
    if (!kept) {
      if (this.kept.size >= KEPT_REPOS) this.kept.delete(this.kept.keys().next().value!);
      kept = { pulls: null, readAt: 0, freshUntil: 0, reading: null, failed: null };
      this.kept.set(key, kept);
    }
    return kept;
  }
}

/** The answer, or null when it isn't there within `ms`. */
const within = <T>(answer: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([answer, new Promise<null>((resolve) => void setTimeout(() => resolve(null), Math.max(ms, 0)).unref?.())]);

/** Why a read failed: GitHub's limit, GitHub out of reach, or a repo Otterflo can't get to any more (GitHub's or Otterflo Cloud's refusal). */
function whyUnread(error: unknown): UnreadReason {
  if (!(error instanceof ProviderError)) return 'unreachable';
  const { kind } = listTrouble(error);
  if (kind === 'rate_limited') return 'rate_limited';
  return kind === 'unreachable' || kind === 'failed' ? 'unreachable' : 'disconnected';
}
