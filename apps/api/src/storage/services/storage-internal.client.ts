import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { idSegment, StorageError, storageFetch, storageJson } from '../lib/storage-http.js';
import type { Author, StorageNode } from '../lib/storage.types.js';

/**
 * The storage service's internal API (`/internal/v1/*`, service token): workspaces and
 * share roots. Errors come out as contract errors, ready for a REST response.
 */
@Injectable()
export class StorageInternalClient {
  private readonly logger = new Logger(StorageInternalClient.name);
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(@InjectEnv() env: Env) {
    this.baseUrl = env.STORAGE_INTERNAL_URL;
    this.token = env.STORAGE_SERVICE_TOKEN;
  }

  /** Creates the storage side of a workspace. Idempotent. */
  async createWorkspace(workspaceId: string, name: string): Promise<void> {
    await this.run('create the workspace', () =>
      storageFetch(this.baseUrl, '/internal/v1/workspaces', {
        method: 'POST',
        token: this.token,
        json: { workspaceId, name },
      }),
    );
  }

  /**
   * Creates a share root (a team folder, or with `private` a private root: contracts/access-token.md,
   * "Private roots"). Idempotent for the same `rootId`.
   */
  createRoot(workspaceId: string, root: { rootId: string; name: string; by: Author; private?: boolean }): Promise<StorageNode> {
    return this.run(
      'create the team folder',
      () =>
        storageJson<StorageNode>(this.baseUrl, `/internal/v1/workspaces/${idSegment(workspaceId, 'workspace')}/roots`, {
          method: 'POST',
          token: this.token,
          json: root,
        }),
      `A folder named "${root.name}" already exists in this workspace.`,
    );
  }

  renameRoot(workspaceId: string, rootId: string, name: string): Promise<StorageNode> {
    return this.run(
      'rename the team folder',
      () =>
        storageJson<StorageNode>(this.baseUrl, `/internal/v1/workspaces/${idSegment(workspaceId, 'workspace')}/roots/${idSegment(rootId, 'folder')}`, {
          method: 'PATCH',
          token: this.token,
          json: { name },
        }),
      `A folder named "${name}" already exists in this workspace.`,
    );
  }

  /** Archives (soft-deletes) a share root. */
  async archiveRoot(workspaceId: string, rootId: string): Promise<void> {
    await this.run('archive the team folder', () =>
      storageFetch(this.baseUrl, `/internal/v1/workspaces/${idSegment(workspaceId, 'workspace')}/roots/${idSegment(rootId, 'folder')}`, {
        method: 'DELETE',
        token: this.token,
      }),
    );
  }

  /**
   * Marks a folder as a repo's (contracts/github.md, "Repo mounts"): storage then refuses writes
   * inside it from every client. `409` when it isn't empty, or is in or around another repo.
   */
  async markRepoFolder(workspaceId: string, nodeId: string, repo: string): Promise<void> {
    await this.run('mark the repo folder', () =>
      storageFetch(this.baseUrl, `/internal/v1/workspaces/${idSegment(workspaceId, 'workspace')}/repo-folders/${idSegment(nodeId, 'folder')}`, {
        method: 'PUT',
        token: this.token,
        json: { repo },
      }),
    );
  }

  /** Lets writes into a folder again, when its repo is unmounted. */
  async unmarkRepoFolder(workspaceId: string, nodeId: string): Promise<void> {
    await this.run('unmark the repo folder', () =>
      storageFetch(this.baseUrl, `/internal/v1/workspaces/${idSegment(workspaceId, 'workspace')}/repo-folders/${idSegment(nodeId, 'folder')}`, {
        method: 'DELETE',
        token: this.token,
      }),
    );
  }

  /** The storage key's versions (contracts/object-storage.md, "For Settings › Otterflo Cloud"). Never key material. */
  storageKey(): Promise<{ encryption: 'on' | 'off'; versions: Array<{ version: number; madeAt: string; current: boolean }> }> {
    return this.run('read the storage key’s versions', () => storageJson(this.baseUrl, '/internal/v1/storage-key', { token: this.token }));
  }

  /** The storage key file's text, for a server admin's backup. The caller checks who asks and records it; never log it. */
  exportStorageKey(): Promise<string> {
    return this.run('export the storage key', async () => (await storageFetch(this.baseUrl, '/internal/v1/storage-key/export', { method: 'POST', token: this.token })).text());
  }

  private async run<T>(action: string, call: () => Promise<T>, conflictMessage?: string): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
      if (error.unavailable) {
        this.logger.warn(`Could not ${action}: ${error.message}`);
        throw storageUnavailable();
      }
      if (error.status === 401 || error.status === 403) {
        this.logger.error(`The storage service refused the service token (${action}): ${error.message}`);
        throw storageUnavailable('The storage service refused this API. Check STORAGE_SERVICE_TOKEN.');
      }
      if (error.status === 409) throw conflict(conflictMessage ?? error.message);
      if (error.status === 404) throw notFound(error.message);
      throw invalid(error.message);
    }
  }
}
