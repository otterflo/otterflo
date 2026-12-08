import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { RootGrants } from '../lib/access-token.js';
import { signJwt } from '../lib/jwt.js';
import { moveTicketClaims } from '../lib/move-ticket.js';
import { SigningKeysService } from './signing-keys.service.js';
import { StorageAccessService } from './storage-access.service.js';

const canWrite = (grants: RootGrants, rootId: string) => !!(grants['*']?.includes('write') || grants[rootId]?.includes('write'));

/**
 * Move tickets (contracts/access-token.md): the storage service moves a node into another share
 * root only with one. The API checks the move first: today, that the person can write both roots.
 */
@Injectable()
export class MoveTicketsService {
  constructor(
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly keys: SigningKeysService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async issue(actor: Actor, workspaceId: string, input: { nodeId: string; parentId: string }): Promise<{ ticket: string; expiresAt: Date }> {
    // The person's own access, as their storage token has it: a node they can't see answers 404, as
    // it does in storage. A signed-in person's includes their own My files, so a file moves between it
    // and a team folder (contracts/product-api.md, "My files and From chats"); a key, a run or a
    // connected agent never reaches My files.
    const session = !actor.apiKey && !actor.run && !actor.connection;
    const access = await this.storageAccess.issue(actor, workspaceId, undefined, session ? { myFiles: 'write' } : {});
    const storage = this.storage.withToken(access.token);
    const [node, parent] = await Promise.all([this.find(() => storage.node(input.nodeId)), this.find(() => storage.node(input.parentId))]);
    if (!node) throw notFound('Node not found.');
    if (!parent) throw notFound('Folder not found.');
    if (node.parentId === null) throw invalid("Team folders can't move into other folders.");
    if (parent.kind !== 'folder') throw invalid('You can only move into a folder.');
    if (node.rootId === parent.rootId) throw invalid('Both are in the same team folder: move it without a ticket.');
    if (!canWrite(access.roots, node.rootId) || !canWrite(access.roots, parent.rootId)) {
      throw forbidden('You can only move between team folders you can change.');
    }
    // Out of someone's My files (into a teamspace): it follows that folder's access from now on, so
    // its shares with people end (contracts/person-shares.md, "Ending"). Shares of items inside it end
    // at their next check, when the storage service no longer finds them there.
    await this.dataSource.query(`DELETE FROM "person_shares" WHERE "node_id" = $1 AND "root_id" = $2`, [node.id, node.rootId]);
    const claims = moveTicketClaims({
      userId: actor.userId,
      workspaceId,
      nodeId: node.id,
      fromRoot: node.rootId,
      parentId: parent.id,
      toRoot: parent.rootId,
      jti: randomUUID(),
    });
    const ticket = signJwt({ ...claims }, await this.keys.signingKey());
    return { ticket, expiresAt: new Date(claims.exp * 1000) };
  }

  private async find(read: () => Promise<StorageNode | null>): Promise<StorageNode | null> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof StorageError && error.unavailable) throw storageUnavailable();
      // Not a node id the storage service takes (a malformed id).
      if (error instanceof StorageError && error.status === 400) return null;
      throw error;
    }
  }
}
