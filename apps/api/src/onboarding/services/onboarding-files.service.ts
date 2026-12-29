import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, storageUnavailable } from '../../common/lib/errors.js';
import { OTTERFLO_AGENT } from '../../memory/services/memory-storage.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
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

  /** Makes a new file. StorageError 409 when its name is taken. */
  async add(path: string, content: Buffer, mediaType: string): Promise<StorageNode> {
    const at = path.lastIndexOf('/');
    const parent = await this.folder(path.slice(0, at));
    return (await this.storage.createFile(parent.id, path.slice(at + 1), content, mediaType)).node;
  }

  /** Saves over the version read. StorageError 409 when someone has saved since. */
  async save(nodeId: string, version: number, content: Buffer, mediaType: string): Promise<StorageNode> {
    return (await this.storage.saveContent(nodeId, version, content, mediaType)).node;
  }

  /** Deletes a file softly, unless it is gone already. */
  async remove(nodeId: string): Promise<void> {
    await this.storage.remove(nodeId).catch((error: unknown) => {
      if (!(error instanceof StorageError && error.status === 404)) throw error;
    });
  }

  /** The names in a folder that contain `match`; none when there is no such folder. */
  async names(path: string, match: string): Promise<string[]> {
    const folder = await this.storage.resolve(path);
    return folder ? (await this.storage.list({ under: folder.id, depth: 1, match })).nodes.map((node) => node.name) : [];
  }

  read(nodeId: string, maxBytes: number, version?: number) {
    return this.storage.readContent(nodeId, version, { maxBytes });
  }

  node(nodeId: string) {
    return this.storage.node(nodeId);
  }

  resolve(path: string) {
    return this.storage.resolve(path);
  }
}

/** Opens a person's files in a workspace with their own storage token: written as them, or by Otterflo for them. */
@Injectable()
export class OnboardingFilesService {
  constructor(
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  async as(actor: Actor, workspaceId: string, agent?: ActingAgent): Promise<PersonFiles> {
    const { token } = await this.storageAccess.issue(actor, workspaceId, agent);
    return new PersonFiles(this.storage.withToken(token));
  }

  /** What setup puts in place: History and Home say Otterflo made it, not the person. */
  asOtterflo(actor: Actor, workspaceId: string): Promise<PersonFiles> {
    return this.as(actor, workspaceId, OTTERFLO_AGENT);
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
