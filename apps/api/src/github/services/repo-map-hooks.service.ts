import { Injectable, type OnModuleInit } from '@nestjs/common';
import { RepoFoldersService } from '../../workspace-map/services/repo-folders.service.js';
import { RepoInfoService } from './repo-info.service.js';
import { RepoReadsService } from './repo-reads.service.js';

/**
 * What the workspace map can't read itself (it doesn't depend on the GitHub module): a mount's info
 * read in the background the first time the map shows it, and the open pull requests
 * `describe_folder` shows (contracts/workspace-map.md, "Repository folders").
 */
@Injectable()
export class RepoMapHooksService implements OnModuleInit {
  constructor(
    private readonly folders: RepoFoldersService,
    private readonly info: RepoInfoService,
    private readonly reads: RepoReadsService,
  ) {}

  onModuleInit(): void {
    this.folders.register({
      unread: (mountId) => this.info.refreshSoon(mountId),
      openPullRequests: (workspaceId, mountId) => this.reads.openPullRequestCount(workspaceId, mountId),
    });
  }
}
