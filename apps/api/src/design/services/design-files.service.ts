import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { DesignError, DesignFiles, type DesignRef } from '../lib/design-files.js';

/** A DesignError as the REST answer (contracts/product-api.md errors). */
export function httpError(error: unknown): never {
  if (error instanceof AppError) throw error;
  if (error instanceof DesignError) {
    switch (error.status) {
      case 403:
        throw forbidden(error.message);
      case 404:
        throw notFound(error.message);
      case 409:
        throw conflict(error.message);
      case 413:
        throw new AppError('invalid', error.message, 413);
      case 503:
        throw storageUnavailable(error.message);
      default:
        throw invalid(error.message);
    }
  }
  if (error instanceof StorageError && error.unavailable) throw storageUnavailable();
  throw error;
}

/**
 * A design's files (contracts/design.md, "The format") for the other design modules: the MCP tools
 * read and write with the storage session they already have (a task run's reaches its team only);
 * REST reads and writes with the caller's own access, as the file reviews do.
 */
@Injectable()
export class DesignFilesService {
  constructor(
    private readonly storage: StoragePublicClient,
    private readonly storageAccess: StorageAccessService,
  ) {}

  /** With a storage session the caller already has (the MCP file tools' token). */
  forSession(session: StorageSession): DesignFiles {
    return new DesignFiles(session);
  }

  /**
   * As the caller, with their own access (and `agent`, when one acts for them). The caller must be a
   * member. A signed-in person's access includes their own My files, as their storage token's does
   * (contracts/product-api.md, "My files and From chats"); an API key's, a run's or a connected
   * agent's never does.
   */
  async forActor(actor: Actor, workspaceId: string, agent?: ActingAgent): Promise<DesignFiles> {
    const session = !actor.apiKey && !actor.run && !actor.connection;
    try {
      const { token } = await this.storageAccess.issue(actor, workspaceId, agent, session ? { myFiles: 'write' } : {});
      return new DesignFiles(this.storage.withToken(token));
    } catch (error) {
      httpError(error);
    }
  }

  /** A design the caller can see, by its folder's node id: 404 when it isn't one, or they can't see it. */
  async designForActor(actor: Actor, workspaceId: string, nodeId: string): Promise<{ files: DesignFiles; design: DesignRef }> {
    const files = await this.forActor(actor, workspaceId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nodeId)) throw notFound('Design not found.');
    try {
      return { files, design: await files.resolve(nodeId) };
    } catch (error) {
      if (error instanceof DesignError && (error.status === 400 || error.status === 404 || error.status === 403)) throw notFound('Design not found.');
      httpError(error);
    }
  }
}
