import { Injectable } from '@nestjs/common';
import type { FileViewed } from '@otterflo/diff';
import { RedisService } from '../../redis/services/redis.service.js';
import type { PullViews } from '../lib/seams.js';

/** How long a mark is kept here. */
const KEEP_SECONDS = 30 * 24 * 60 * 60;

/**
 * Viewed marks until stream D's GitViewsService lands (contracts/git-changes.md, "Viewed and new to
 * you"): per person, mount, branch and path, at the blob marked, in Redis for 30 days. A file is
 * viewed while its blob is the one marked, and stale once it changed. pull-requests.module.ts swaps
 * it for stream D's service in one line.
 */
@Injectable()
export class InterimPullViews implements PullViews {
  constructor(private readonly redis: RedisService) {}

  async mark(input: { userId: string; mountId: string; branch: string; path: string; blobSha: string; viewed: boolean }): Promise<FileViewed> {
    const key = this.key(input);
    if (input.viewed) {
      await this.redis.client.hset(key, input.path, input.blobSha);
      await this.redis.client.expire(key, KEEP_SECONDS);
      return { viewed: true, stale: false };
    }
    await this.redis.client.hdel(key, input.path);
    return { viewed: false, stale: false };
  }

  async marks(input: { userId: string; mountId: string; branch: string; files: ReadonlyArray<{ path: string; blobSha: string | null }> }): Promise<Record<string, FileViewed>> {
    const marked = await this.redis.client.hgetall(this.key(input));
    const out: Record<string, FileViewed> = {};
    for (const file of input.files) {
      const blob = marked[file.path];
      if (blob === undefined) continue;
      out[file.path] = blob === (file.blobSha ?? '') ? { viewed: true, stale: false } : { viewed: false, stale: true };
    }
    return out;
  }

  private key(input: { userId: string; mountId: string; branch: string }): string {
    return `otterflo:pull-views:${input.userId}:${input.mountId}:${Buffer.from(input.branch).toString('base64url')}`;
  }
}
