import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { idSegment, StorageError, storageJson } from '../../storage/lib/storage-http.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type ActingAgent, accessTokenClaims, OTTERFLO_SYSTEM, type RootGrants, type StorageAction } from '../../tokens/lib/access-token.js';
import { signJwt } from '../../tokens/lib/jwt.js';
import { SigningKeysService } from '../../tokens/services/signing-keys.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';

/** The index reads files with its own token: every root, read only. Nothing it does is a change. */
export const INDEX_READER = { userId: 'otterflo-tasks-index', name: 'Otterflo tasks index' } as const;
const INDEX_ROOTS: RootGrants = { '*': ['list', 'read'] };
/**
 * The one-time move of projects into their team's projects folder (contracts/tasks-api.md, "The
 * projects folder") changes files as "Otterflo", a system identity, and as nothing else.
 */
export const PROJECTS_MOVER = OTTERFLO_SYSTEM;
/**
 * What the mover may do, in one team folder per token: see what is there, make the projects
 * folder and move folders into it. It reads no file: it moves folders whole, unopened.
 */
const MOVER_ACTIONS: StorageAction[] = ['list', 'write'];
/**
 * Only to rewrite a task file whose `design:` names a path in a folder that moved, the mover also
 * reads, in the team folder that holds that task file (FolderMovesService.followMove).
 */
const MOVER_TASK_FILE_ACTIONS: StorageAction[] = ['list', 'read', 'write'];
/** Index tokens are reused until this long before they expire. */
const TOKEN_REUSE_MS = 8 * 60_000;

/** The storage service as one person (or agent, or the index), with the node routes tasks need. */
export class TaskStorage {
  constructor(
    readonly files: StorageSession,
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  /** A node by id, or null when it's gone (or out of reach). */
  async node(nodeId: string): Promise<StorageNode | null> {
    try {
      return await storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, { token: this.token });
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return null;
      throw error;
    }
  }

  /** Renames a file or folder (not a team folder). */
  async rename(nodeId: string, name: string): Promise<StorageNode> {
    return storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, {
      method: 'PATCH',
      token: this.token,
      json: { name },
    });
  }

  /** Moves a file or folder into another folder of the same share root, keeping its name. */
  async move(nodeId: string, parentId: string): Promise<StorageNode> {
    return storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, {
      method: 'PATCH',
      token: this.token,
      json: { parentId },
    });
  }

  /**
   * The folder `name` inside `parent`, created when it's missing. A file of that name is a
   * conflict, said with `fileMessage` when given.
   */
  async folderIn(parent: StorageNode, name: string, fileMessage?: (path: string) => string): Promise<StorageNode> {
    const path = parent.path === '/' ? `/${name}` : `${parent.path}/${name}`;
    const existing = await this.files.resolve(path);
    if (existing?.kind === 'folder') return existing;
    if (existing) throw conflict(fileMessage ? fileMessage(existing.path) : `${existing.path} is a file, not a folder.`);
    try {
      return await this.files.createFolder(parent.id, name);
    } catch (error) {
      // Someone made it at the same moment.
      if (error instanceof StorageError && error.status === 409) {
        const raced = await this.files.resolve(path);
        if (raced?.kind === 'folder') return raced;
      }
      throw error;
    }
  }
}

/**
 * Opens the storage service for tasks: as the person acting (so every change is a version with
 * their name on it, and "<agent> for <person>" when an agent acts), or as the index.
 */
@Injectable()
export class TaskStorageService {
  private readonly baseUrl: string;
  private readonly indexTokens = new Map<string, { token: string; renewAt: number }>();

  constructor(
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly keys: SigningKeysService,
    @InjectEnv() env: Env,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    this.baseUrl = env.STORAGE_INTERNAL_URL;
  }

  /** The person's access (API keys outside MCP act as "<key name> for <person>"). */
  async as(actor: Actor, workspaceId: string, agent?: ActingAgent | null): Promise<TaskStorage> {
    const { token } = await this.storageAccess.issue(actor, workspaceId, agent ?? undefined);
    return new TaskStorage(this.storage.withToken(token), this.baseUrl, token);
  }

  /** Read access for building the index: to every root, or to one team folder (`rootId`). */
  async forIndex(workspaceId: string, given?: string): Promise<TaskStorage> {
    // Never a private root (a chat's files): its tasks aren't the workspace's (contracts/access-token.md, "Private roots").
    const rootId = given && !isPrivateRootId(given) ? given : undefined;
    const cacheKey = `${workspaceId}:${rootId ?? '*'}`;
    const cached = this.indexTokens.get(cacheKey);
    let token = cached && cached.renewAt > Date.now() ? cached.token : null;
    if (!token) {
      const key = await this.keys.signingKey();
      const claims = accessTokenClaims({
        userId: INDEX_READER.userId,
        name: INDEX_READER.name,
        workspaceId,
        roots: rootId ? { [rootId]: ['list', 'read'] } : INDEX_ROOTS,
        jti: randomUUID(),
      });
      token = signJwt({ ...claims }, key);
      this.indexTokens.set(cacheKey, { token, renewAt: Date.now() + TOKEN_REUSE_MS });
      if (this.indexTokens.size > 1000) this.indexTokens.delete(this.indexTokens.keys().next().value!);
    }
    return new TaskStorage(this.storage.withToken(token), this.baseUrl, token);
  }

  /**
   * The projects mover's access, for the one-time move alone (ProjectsFolderMoveService): list and
   * write in one team folder of the workspace (`rootId`), as PROJECTS_MOVER; with `readTaskFiles`,
   * read too, for rewriting the `design:` of task files there and nothing else. Never a private
   * root (a chat's files, a person's own), never every root, and never a root that isn't one of
   * the workspace's team folders: those throw. Not cached: a token lives 10 minutes.
   */
  async forProjectsMove(workspaceId: string, rootId: string, options: { readTaskFiles?: boolean } = {}): Promise<TaskStorage> {
    if (!isUuid(workspaceId) || !isUuid(rootId) || isPrivateRootId(rootId)) {
      throw new Error(`The projects mover reaches team folders only, not ${rootId}.`);
    }
    const teams: unknown[] = await this.dataSource.query(`SELECT 1 FROM teams WHERE workspace_id = $1 AND root_id = $2`, [workspaceId, rootId]);
    if (!teams.length) throw new Error(`The projects mover reaches team folders only, not ${rootId}.`);
    const claims = accessTokenClaims({
      userId: PROJECTS_MOVER.userId,
      name: PROJECTS_MOVER.name,
      workspaceId,
      roots: { [rootId]: [...(options.readTaskFiles ? MOVER_TASK_FILE_ACTIONS : MOVER_ACTIONS)] },
      jti: randomUUID(),
    });
    const token = signJwt({ ...claims }, await this.keys.signingKey());
    return new TaskStorage(this.storage.withToken(token), this.baseUrl, token);
  }
}

/**
 * A storage failure as a contract error for REST. `what` names the thing, as in
 * "/Marketing/Projects/Spring launch".
 */
export function storageProblem(error: unknown, what: string): unknown {
  if (!(error instanceof StorageError)) return error;
  if (error.unavailable) return storageUnavailable();
  if (error.status === 401) return storageUnavailable('The storage service refused the access token. Try again.');
  if (error.status === 403) return forbidden(`You can't change ${what}.`);
  if (error.status === 404) return notFound(`${what} was not found in storage.`);
  if (error.status === 409) return conflict(`${what}: ${error.message}`);
  return invalid(`${what}: ${error.message}`);
}
