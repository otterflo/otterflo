import { readFile } from 'node:fs/promises';
import { Injectable, Logger } from '@nestjs/common';
import { unavailable } from '../../common/lib/errors.js';
import { cleanRelease, type RunnerRelease } from '../lib/runner-heartbeat.js';

/** Otterflo's release feed: the release document the runners of this API's version should run. */
export const DEFAULT_RELEASES_URL = 'https://releases.otterflo.com/runner/latest.json';
const CACHE_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

/**
 * The runner release this server names (contracts/run-locations.md, "Install" and "Updates"):
 * the document at `RUNNER_RELEASES_URL` (an http(s) address, or a file on this server for an
 * offline install), checked for its shape and kept five minutes. Otterflo's release key signs it;
 * the runner and the install script check the signature, so this server can't change a release.
 */
@Injectable()
export class RunnerReleasesService {
  private readonly logger = new Logger(RunnerReleasesService.name);
  private cached: { at: number; release: (RunnerRelease & { minVersion: string | null }) | null } | null = null;

  /** `RUNNER_RELEASES_URL`, or Otterflo's feed. */
  get source(): string {
    return process.env.RUNNER_RELEASES_URL?.trim() || DEFAULT_RELEASES_URL;
  }

  /** `GET /v1/runner/release`: `503` while the feed can't be read or answers something unusable. */
  async release(): Promise<RunnerRelease> {
    const release = await this.current();
    if (!release) throw unavailable("This Otterflo server can't name a runner release right now. Try again later, or ask its operator to check RUNNER_RELEASES_URL.");
    return { version: release.version, assets: release.assets, signature: release.signature };
  }

  /** The versions a heartbeat's answer names: only what was read already, so a heartbeat never waits on the feed. */
  known(): { latestVersion: string; minVersion: string | null } | null {
    const release = this.cached && Date.now() - this.cached.at < CACHE_MS * 12 ? this.cached.release : null;
    return release ? { latestVersion: release.version, minVersion: release.minVersion } : null;
  }

  private async current(): Promise<(RunnerRelease & { minVersion: string | null }) | null> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.release;
    const source = this.source;
    let release: (RunnerRelease & { minVersion: string | null }) | null = null;
    try {
      const text = /^https?:\/\//i.test(source)
        ? await fetch(source, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' }).then(async (res) => {
            if (!res.ok) throw new Error(`it answered ${res.status}`);
            return res.text();
          })
        : await readFile(source.replace(/^file:\/\//, ''), 'utf8');
      release = cleanRelease(JSON.parse(text));
      if (!release) this.logger.warn(`The runner release at ${source} doesn't have the release's shape.`);
    } catch (error) {
      this.logger.warn(`The runner release at ${source} can't be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.cached = { at: Date.now(), release: release ?? this.cached?.release ?? null };
    return this.cached.release;
  }
}
