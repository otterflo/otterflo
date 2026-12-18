import { Injectable } from '@nestjs/common';
import type { FileViewed } from '@otterflo/diff';
import { GitViewsService } from '../../git-changes/services/git-views.service.js';
import type { PullViews } from '../lib/seams.js';

/**
 * PULL_VIEWS over stream D's GitViewsService (contracts/git-changes.md, "Viewed and new to you"):
 * the pull request page's Viewed marks are the same marks the task's Code tab reads, per person,
 * mount, branch and path, at the blob marked. A file is viewed while its blob is the one marked,
 * and stale once it changed; a file with no blob is marked at '' as GitViewsService does.
 */
@Injectable()
export class GitChangesPullViews implements PullViews {
  constructor(private readonly views: GitViewsService) {}

  async mark(input: { userId: string; mountId: string; branch: string; path: string; blobSha: string; viewed: boolean }): Promise<FileViewed> {
    await this.views.mark(input.userId, input.mountId, { branch: input.branch, path: input.path, viewed: input.viewed, blobSha: input.blobSha || null });
    return { viewed: input.viewed, stale: false };
  }

  async marks(input: { userId: string; mountId: string; branch: string; files: ReadonlyArray<{ path: string; blobSha: string | null }> }): Promise<Record<string, FileViewed>> {
    // Every file as GitViewsService's blob rule reads it: the blob the page has for it now.
    const files = input.files.map((file) => ({ path: file.path, status: 'modified', oldSha: null, newSha: file.blobSha }));
    return (await this.views.viewer(input.userId, input.mountId, input.branch, files)).viewed;
  }
}
