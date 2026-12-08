import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import { normalizeDevice } from '../../desktop/lib/desktop-sign-in.js';
import type { Env } from '../../config/lib/env.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type ActingAgent, type ItemGrant, LABEL_AGENTS, MAX_TOKEN_ITEMS, type RootGrants, rootGrants } from '../lib/access-token.js';
import { sharedItemGrants } from '../../person-shares/lib/person-shares.js';
import { AccessTokensService } from './access-tokens.service.js';

export interface StorageAccess {
  token: string;
  expiresAt: Date;
  storageUrl: string;
  roots: RootGrants;
  /** Items others shared with the person (the `items` claim); absent from tokens that name none. */
  items?: ItemGrant[];
}

/** The grants for `onlyRoots` alone, of the ones in `grants` ("*" reaches every root). */
export function narrowGrants(grants: RootGrants, onlyRoots: string[]): RootGrants {
  const narrowed: RootGrants = {};
  for (const rootId of onlyRoots) {
    const actions = grants[rootId] ?? grants['*'];
    if (actions?.length) narrowed[rootId] = [...actions];
  }
  return narrowed;
}

/**
 * The grants with `write` kept only on `writeRoots` (where they had it): every other root stays
 * listable and readable. For a run kept to one folder (contracts/onboarding.md).
 */
export function limitWrites(grants: RootGrants, writeRoots: string[]): RootGrants {
  const limited: RootGrants = {};
  for (const [root, actions] of Object.entries(grants)) {
    const rest = actions.filter((action) => action !== 'write');
    if (rest.length) limited[root] = rest;
  }
  for (const root of writeRoots) {
    const had = grants[root] ?? grants['*'];
    if (!had?.includes('write')) continue;
    limited[root] = [...new Set([...(limited[root] ?? had.filter((action) => action !== 'write')), 'write' as const])];
  }
  return limited;
}

/** What the desktop app may ask a storage token to say (contracts/desktop.md, "Agent and device labels"). */
export interface StorageTokenLabels {
  agent?: string;
  device?: string;
}

/**
 * The agent and device a storage token is labeled with. Only a session made by desktop sign-in
 * may ask for labels (`400` otherwise); `agent` may only be `claude-code`, `codex` or
 * `antigravity`. A label grants nothing: the token's roots stay the person's.
 */
export function storageTokenLabels(actor: Actor, labels: StorageTokenLabels | undefined): { agent?: ActingAgent; device?: string } {
  const asked = labels ?? {};
  if (asked.agent === undefined && asked.device === undefined) return {};
  if (!actor.desktop || actor.apiKey || actor.run) {
    throw invalid('Agent and device labels are only for the Otterflo app, signed in with desktop sign-in.');
  }
  const result: { agent?: ActingAgent; device?: string } = {};
  if (asked.agent !== undefined) {
    // Own keys only: "constructor" isn't an agent.
    const agent = Object.hasOwn(LABEL_AGENTS, asked.agent) ? LABEL_AGENTS[asked.agent] : undefined;
    if (!agent) throw invalid(`agent must be one of: ${Object.keys(LABEL_AGENTS).join(', ')}.`);
    result.agent = agent;
  }
  if (asked.device !== undefined) {
    const device = normalizeDevice(asked.device);
    if (!device) throw invalid('device must be 1 to 64 characters, without control characters.');
    result.device = device;
  }
  return result;
}

/** Issues storage access tokens with the roots the caller's role allows. */
@Injectable()
export class StorageAccessService {
  private readonly storageUrl: string;

  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly teams: TeamsService,
    private readonly tokens: AccessTokensService,
    private readonly myFiles: MyFilesService,
    @InjectEnv() env: Env,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    this.storageUrl = env.STORAGE_PUBLIC_URL;
  }

  /**
   * A token for `actor` in a workspace. `agent` is the agent acting for the person (MCP);
   * requests made with an API key are otherwise attributed to the key. `onlyRoots` narrows the
   * token to those share roots, of the ones the person can reach (an agent run's folder).
   * `runId` is the agent run the token is for, so the storage service records it on every change
   * made with it (contracts/access-token.md, `run`); a run token's actor gives its run without it.
   * `device` is the desktop app's device label (`dev`), from storageTokenLabels only. `myFiles`
   * adds the person's own My files when they have one (contracts/access-token.md, "Private roots"):
   * `write` for their signed-in session's token, `read` to look up what they attach; a run's
   * tokens take it from the run (`runs.my_files`), read-only, and nothing else ever does.
   */
  async issue(
    actor: Actor,
    workspaceId: string,
    agent?: ActingAgent,
    options: { onlyRoots?: string[]; runId?: string; writeRoots?: string[]; device?: string; myFiles?: 'write' | 'read' } = {},
  ): Promise<StorageAccess> {
    const { role } = await this.access.membership(actor, workspaceId);
    const rootIds = role === 'member' ? await this.teams.memberRootIds(workspaceId, actor.userId) : [];
    const granted = options.onlyRoots ? narrowGrants(rootGrants(role, rootIds), options.onlyRoots) : rootGrants(role, rootIds);
    const limited = options.writeRoots ? limitWrites(granted, options.writeRoots) : granted;
    // A chat run reads its chat's own files (a private root `"*"` never reaches; contracts/access-token.md,
    // "Run tokens"): every reader of the chat can open them, so they never narrow.
    const runId = options.runId ?? actor.run?.id ?? null;
    const ofRun = runId ? await this.privateRootsOfRun(runId) : null;
    const roots: RootGrants = { ...limited };
    if (ofRun?.chatRoot) roots[ofRun.chatRoot] = ['list', 'read'];
    // Their My files: a run's only when its person chose it (contracts/product-api.md, "Runs and My files").
    const mine = ofRun ? ofRun.myFilesRoot : options.myFiles ? await this.myFiles.rootOf(workspaceId, actor.userId) : null;
    if (mine) roots[mine] = ofRun || options.myFiles === 'read' ? ['list', 'read'] : ['list', 'read', 'write'];
    // What others shared with them reaches exactly where their My files does: their session (at each
    // share's level), a look-up of what they attach, and a chat run they chose their files for, read
    // only (contracts/person-shares.md, "Storage access").
    const withItems = ofRun ? !!ofRun.myFilesRoot : !!options.myFiles;
    const items = withItems
      ? await sharedItemGrants((sql, params) => this.dataSource.query(sql, params), workspaceId, actor.userId, {
          readOnly: !!ofRun || options.myFiles === 'read',
          limit: MAX_TOKEN_ITEMS,
        })
      : [];
    const { token, expiresAt } = await this.tokens.mint({
      userId: actor.userId,
      name: displayName(actor),
      workspaceId,
      roots,
      agent: agent ?? actorAgent(actor),
      runId: options.runId ?? actor.run?.id ?? null,
      device: options.device ?? null,
      items,
    });
    return { token, expiresAt, storageUrl: this.storageUrl, roots, items };
  }

  /** The caller's membership of a workspace (`404` when they have none), by id or address. */
  membershipOf(actor: Actor, workspaceId: string) {
    return this.access.membership(actor, workspaceId);
  }

  /**
   * A token naming only `roots`, for a person the caller has already checked (a chat's files token:
   * contracts/product-api.md, "Pasting and dropping files into a message"). Their workspace role
   * plays no part: owners and admins get nothing more.
   */
  async issueRoots(actor: Actor, workspaceId: string, roots: RootGrants): Promise<StorageAccess> {
    await this.access.membership(actor, workspaceId);
    const { token, expiresAt } = await this.tokens.mint({
      userId: actor.userId,
      name: displayName(actor),
      workspaceId,
      roots,
      agent: actorAgent(actor),
      runId: actor.run?.id ?? null,
      device: null,
    });
    return { token, expiresAt, storageUrl: this.storageUrl, roots };
  }

  /**
   * The private roots a run reads: its chat's own files, when the chat has any, and its person's My
   * files, when they let a chat run reach them (`runs.my_files`).
   */
  private async privateRootsOfRun(runId: string): Promise<{ chatRoot: string | null; myFilesRoot: string | null }> {
    const rows: Array<{ files_root_id: string | null; my_files_root: string | null }> = await this.dataSource.query(
      `SELECT c."files_root_id",
         CASE WHEN r."my_files" AND r."kind" = 'chat' THEN
           (SELECT pr."root_id" FROM "person_roots" pr WHERE pr."workspace_id" = r."workspace_id" AND pr."user_id" = r."started_by")
         END AS "my_files_root"
       FROM "runs" r LEFT JOIN "chats" c ON c."id" = r."chat_id"
       WHERE r."id" = $1`,
      [runId],
    );
    return { chatRoot: rows[0]?.files_root_id ?? null, myFilesRoot: rows[0]?.my_files_root ?? null };
  }
}
