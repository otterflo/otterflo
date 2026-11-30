import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { readMountEntries } from '../../github/lib/mount-entries.js';
import type { RepoFolder } from '../lib/map-types.js';

/** What the GitHub module adds (it registers these): a mount's info read in the background, and its open pull requests. */
export interface RepoFolderHooks {
  /** A mount whose info was never read from GitHub: read it, in the background. */
  unread(mountId: string): void;
  /** How many pull requests are open on a mount's repo, or null when GitHub can't say now (Reads' cached list). */
  openPullRequests(workspaceId: string, mountId: string): Promise<number | null>;
}

/**
 * The GitHub repositories mounted in a workspace's tree, each at its real path, for the map's
 * `kind: "repo"` folders (contracts/workspace-map.md, "Repository folders"; contracts/github.md,
 * "Repo mounts" and "Repo info"). Read from the mounts' table at each request, like data sources,
 * without the GitHub module (which depends on runs, as the map does): what GitHub says comes as the
 * mount keeps it, and the GitHub module registers the hooks for the rest. The map shows a repository
 * only at a path its reader can open. Build and test commands aren't known yet.
 */
@Injectable()
export class RepoFoldersService {
  private hooks: RepoFolderHooks | null = null;
  /** Mounts this instance asked to read already: one background read each. */
  private readonly asked = new Set<string>();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Set by the GitHub module when it starts. */
  register(hooks: RepoFolderHooks): void {
    this.hooks = hooks;
  }

  async forWorkspace(workspaceId: string): Promise<RepoFolder[]> {
    const mounts = await readMountEntries(this.dataSource, workspaceId);
    for (const mount of mounts) {
      if (mount.infoAt || this.asked.has(mount.id) || !this.hooks) continue;
      this.asked.add(mount.id);
      this.hooks.unread(mount.id);
    }
    return mounts.map((mount) => ({
      path: mount.path,
      repo: mount.repo,
      defaultBranch: mount.defaultBranch,
      build: null,
      test: null,
      summary: mount.summary ?? null,
      description: mount.description ?? null,
      languages: mount.languages ?? [],
      openPullRequests: null,
      readme: mount.readme?.lines.length ? mount.readme : null,
    }));
  }

  /** How many pull requests are open on the repo at a path, for `describe_folder`; null when GitHub can't say. */
  async openPullRequests(workspaceId: string, path: string): Promise<number | null> {
    if (!this.hooks) return null;
    const mount = (await readMountEntries(this.dataSource, workspaceId)).find((candidate) => candidate.path.toLowerCase() === path.toLowerCase());
    return mount ? this.hooks.openPullRequests(workspaceId, mount.id) : null;
  }
}
