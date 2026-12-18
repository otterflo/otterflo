import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CheckLog } from '../../runs/lib/check-fix.js';
import { cleanLog, failedJobs, LOG_LIMITS, logTail } from '../lib/check-logs.js';
import { type CheckInfo, GITHUB_PROVIDER, type GithubLink, type GithubProvider } from '../lib/github-provider.js';

/**
 * The end of each failing GitHub Actions job's log on a commit (contracts/github.md, "Logs of
 * failing checks"), for a watched pull request's wake and for "Fix the failing check": at most
 * LOG_LIMITS.jobs jobs, the last LOG_LIMITS.lines lines of each, LOG_LIMITS.bytes in all. A log
 * that can't be read (the installation hasn't accepted Actions read yet, the log expired, GitHub
 * out of reach) is left out: the run starts without it. Never throws.
 */
@Injectable()
export class GithubCheckLogsService {
  private readonly logger = new Logger(GithubCheckLogsService.name);

  constructor(@Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider) {}

  /**
   * The logs of the failed jobs on `sha` named `names` (null: every failed job; `orAll`: every
   * failed job when none named is one, failedJobs). `checks`: the commit's checks when the caller
   * read them already.
   */
  async forFailed(
    link: GithubLink,
    repo: string,
    sha: string,
    names: readonly string[] | null,
    options: { checks?: readonly CheckInfo[]; orAll?: boolean } = {},
  ): Promise<CheckLog[]> {
    if (!this.provider.jobLog) return [];
    try {
      const jobs = failedJobs(options.checks ?? (await this.provider.checks(link, repo, sha)), names, options.orAll);
      if (!jobs.length) return [];
      const bytes = Math.floor(LOG_LIMITS.bytes / jobs.length);
      const logs = await Promise.all(
        jobs.map(async (job): Promise<CheckLog | null> => {
          const log = await this.provider.jobLog!(link, repo, job.jobId!).catch(() => null);
          if (!log?.text.trim()) return null;
          const { tail, truncated } = logTail(cleanLog(log.text), { lines: LOG_LIMITS.lines, bytes }, log.truncated);
          return { check: job.name, jobId: job.jobId!, url: job.url, tail, truncated: truncated || log.truncated };
        }),
      );
      return logs.filter((log): log is CheckLog => log !== null);
    } catch (error) {
      this.logger.warn(`No job logs for ${repo}@${sha.slice(0, 12)}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }
}
