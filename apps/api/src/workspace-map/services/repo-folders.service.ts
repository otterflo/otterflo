import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { readMountEntries } from '../../github/lib/mount-entries.js';
import type { RepoFolder } from '../lib/map-types.js';

/**
 * The GitHub repositories mounted in a workspace's tree, each at its real path, for the map's
 * `kind: "repo"` folders (contracts/workspace-map.md, "Repository folders"; contracts/github.md,
 * "Repo mounts"). Read from the mounts' table at each request, like data sources, without the
 * GitHub module (which depends on runs, as the map does); the map shows a repository only at a
 * path its reader can open. Build and test commands aren't known yet.
 */
@Injectable()
export class RepoFoldersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async forWorkspace(workspaceId: string): Promise<RepoFolder[]> {
    const mounts = await readMountEntries(this.dataSource, workspaceId);
    return mounts.map((mount) => ({ path: mount.path, repo: mount.repo, defaultBranch: mount.defaultBranch, build: null, test: null }));
  }
}
