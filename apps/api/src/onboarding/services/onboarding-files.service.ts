import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, storageUnavailable } from '../../common/lib/errors.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';

/** Folders and files onboarding writes, as one person, in one workspace. */
export class PersonFiles {
  constructor(private readonly storage: StorageSession) {}

  /** The folder at a workspace path (`/General/Company/brand`), made below its team folder when missing. */
  async folder(path: string): Promise<StorageNode> {
    const segments = path.split('/').filter(Boolean);
    let node = await this.storage.resolve(`/${segments[0]}`);
    if (!node) throw invalid(`There is no team folder ${segments[0]}.`);
    for (let depth = 1; depth < segments.length; depth++) {
      const at = `/${segments.slice(0, depth + 1).join('/')}`;
      const found = await this.storage.resolve(at);
      if (found) {
        if (found.kind !== 'folder') throw invalid(`${at} is a file.`);
        node = found;
        continue;
      }
      try {
        node = await this.storage.createFolder(node.id, segments[depth]!);
      } catch (error) {
        // Made by someone else just now.
        const again = error instanceof StorageError && error.status === 409 ? await this.storage.resolve(at) : null;
        if (!again) throw error;
        node = again;
      }
    }
    return node;
  }

  /** Writes a file, making it or saving a new version over it. Returns its node. */
  async write(path: string, content: Buffer, mediaType: string): Promise<StorageNode> {
    const at = path.lastIndexOf('/');
    const parent = await this.folder(path.slice(0, at));
    const name = path.slice(at + 1);
    const existing = await this.storage.resolve(path);
    if (existing) {
      if (existing.kind === 'folder') throw invalid(`${path} is a folder.`);
      return (await this.storage.saveContent(existing.id, existing.version ?? 1, content, mediaType)).node;
    }
    return (await this.storage.createFile(parent.id, name, content, mediaType)).node;
  }

  /** Writes a file only when nothing is at its path yet. */
  async create(path: string, content: Buffer, mediaType: string): Promise<StorageNode> {
    const existing = await this.storage.resolve(path);
    return existing ?? this.write(path, content, mediaType);
  }

  read(nodeId: string, maxBytes: number) {
    return this.storage.readContent(nodeId, undefined, { maxBytes });
  }

  node(nodeId: string) {
    return this.storage.node(nodeId);
  }

  resolve(path: string) {
    return this.storage.resolve(path);
  }
}

/** Opens a person's files in a workspace with their own storage token: everything is written as them. */
@Injectable()
export class OnboardingFilesService {
  constructor(
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  async as(actor: Actor, workspaceId: string): Promise<PersonFiles> {
    const { token } = await this.storageAccess.issue(actor, workspaceId);
    return new PersonFiles(this.storage.withToken(token));
  }

  /** Runs storage work, answering 503 while the storage service is down. */
  async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof StorageError && error.unavailable) throw storageUnavailable();
      throw error;
    }
  }
}
