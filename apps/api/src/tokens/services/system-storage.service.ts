import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { isUuid } from '../../common/lib/ids.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { accessTokenClaims, OTTERFLO_SYSTEM, type StorageAction } from '../lib/access-token.js';
import { signJwt } from '../lib/jwt.js';
import { SigningKeysService } from './signing-keys.service.js';

/** A team folder of a workspace, by its root. */
export interface TeamFolder {
  rootId: string;
  name: string;
  isGeneral: boolean;
}

/**
 * Storage tokens for Otterflo itself (OTTERFLO_SYSTEM, "Otterflo"), for the changes it makes on
 * its own: each reaches one team folder of the workspace with the actions asked for, lives as
 * long as any storage token (10 minutes), and is never "*" nor a private root (My files, a
 * chat's files), which Otterflo never reaches.
 */
@Injectable()
export class SystemStorageService {
  constructor(
    private readonly keys: SigningKeysService,
    private readonly storage: StoragePublicClient,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** The team folder whose root this is, or null for anything else (a private root, another workspace's). */
  async teamFolder(workspaceId: string, rootId: string): Promise<TeamFolder | null> {
    if (!isUuid(workspaceId) || !isUuid(rootId) || isPrivateRootId(rootId)) return null;
    const rows: Array<{ root_id: string; name: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT root_id, name, is_general FROM teams WHERE workspace_id = $1 AND root_id = $2`,
      [workspaceId, rootId],
    );
    return rows[0] ? { rootId: rows[0].root_id, name: rows[0].name, isGeneral: rows[0].is_general } : null;
  }

  /** The team folder named `name` (any case), as a path's first name: null when no team has it. */
  async teamFolderNamed(workspaceId: string, name: string): Promise<TeamFolder | null> {
    if (!isUuid(workspaceId)) return null;
    const rows: Array<{ root_id: string; name: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT root_id, name, is_general FROM teams WHERE workspace_id = $1 AND lower(name) = lower($2) ORDER BY is_general DESC, id LIMIT 1`,
      [workspaceId, name],
    );
    return rows[0] ? { rootId: rows[0].root_id, name: rows[0].name, isGeneral: rows[0].is_general } : null;
  }

  /** Otterflo's session for one team folder, with `actions` there and nothing else; null when `rootId` isn't one of the workspace's team folders. */
  async forTeamFolder(workspaceId: string, rootId: string, actions: StorageAction[]): Promise<StorageSession | null> {
    if (!(await this.teamFolder(workspaceId, rootId))) return null;
    const claims = accessTokenClaims({
      userId: OTTERFLO_SYSTEM.userId,
      name: OTTERFLO_SYSTEM.name,
      workspaceId,
      roots: { [rootId]: [...new Set(actions)] },
      jti: randomUUID(),
    });
    return this.storage.withToken(signJwt({ ...claims }, await this.keys.signingKey()));
  }
}
