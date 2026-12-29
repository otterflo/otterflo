import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { CallToolResult } from '@modelcontextprotocol/client';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { customPluginUrl } from '../../common/lib/app-links.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import { type FetchLike, guardedFetch } from '../lib/guarded-fetch.js';
import {
  authHeaders,
  beginSignIn,
  canRegister,
  type Credentials,
  credentialsOf,
  discoverOAuth,
  expiresAtOf,
  finishSignIn,
  handleOf,
  type OAuthSetup,
  OAuthSetupError,
  refreshTokens,
  registerOtterflo,
} from '../lib/oauth.js';
import { callRemoteTool, type Listing, listRemoteTools, RemoteError } from '../lib/remote-client.js';
import { type ConnectionRow, connectionOwner, DEFAULT_KEY_HEADER, keyHeaders, type ServerRow } from '../lib/servers.js';
import { McpToolsService } from './mcp-tools.service.js';

/** How long a sign-in may take, from its start to the browser's return. */
const SIGN_IN_MINUTES = 15;
/** Tokens this close to expiring are refreshed before a call. */
const REFRESH_MARGIN_MS = 60_000;

export const SERVER_COLUMNS = `s.*, o."name" AS "owner_name", c."name" AS "created_by_name"`;
export const SERVER_FROM = `"mcp_servers" s LEFT JOIN "users" o ON o."id" = s."owner_user_id" LEFT JOIN "users" c ON c."id" = s."created_by"`;
const CONNECTION_COLUMNS = `k.*, u."name" AS "user_name"`;
const CONNECTION_FROM = `"mcp_server_connections" k LEFT JOIN "users" u ON u."id" = k."user_id"`;

export interface SignInView {
  id: string;
  status: 'pending' | 'done' | 'failed' | 'used';
  serverId: string;
  url: string;
  /** Who it signed in as, when the server says. */
  handle: string | null;
  error: string | null;
}

/** What a listing or a call met: a connection that needs a new sign-in is marked so on the way. */
export class ConnectionProblem extends Error {
  constructor(
    /** `unanswered`: a tool was called and no answer came back, so nobody can tell whether it was done. */
    readonly kind: 'needs_sign_in' | 'unreachable' | 'refused' | 'unanswered',
    message: string,
  ) {
    super(message);
    this.name = 'ConnectionProblem';
  }
}

/**
 * Sign-ins to custom plugins and what they make (contracts: custom plugins, "Sign in"): OAuth per
 * MCP's authorization spec or a pasted key, sealed credentials, token refresh, and every request
 * to a server (its tools listed, a tool called) with the right connection.
 */
@Injectable()
export class McpConnectionsService {
  private readonly logger = new Logger(McpConnectionsService.name);
  private readonly sealer: Sealer;
  /** ALLOW_PRIVATE_MCP_SERVERS; the e2e tests turn it off to see a refusal. */
  allowPrivate: boolean;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectEnv() private readonly env: Env,
    keyring: Keyring,
    private readonly tools: McpToolsService,
  ) {
    this.sealer = keyring.sealer('secret-value');
    this.allowPrivate = env.ALLOW_PRIVATE_MCP_SERVERS;
  }

  fetch(): FetchLike {
    return guardedFetch({ allowPrivate: this.allowPrivate });
  }

  /** Where every sign-in comes back: the API's own callback, registered with each server. */
  get redirectUri(): string {
    return `${this.env.API_PUBLIC_URL.replace(/\/+$/, '')}/v1/mcp-servers/oauth/callback`;
  }

  // --- rows -------------------------------------------------------------------------------------

  /** A server's row; with `hold`, nobody else changes it or its tools until `manager`'s transaction ends (agents' calls don't wait for it). */
  async server(serverId: string, manager: EntityManager = this.db.manager, hold = false): Promise<ServerRow | null> {
    if (!isUuid(serverId)) return null;
    const rows: ServerRow[] = await manager.query(`SELECT ${SERVER_COLUMNS} FROM ${SERVER_FROM} WHERE s."id" = $1${hold ? ' FOR NO KEY UPDATE OF s' : ''}`, [serverId]);
    return rows[0] ?? null;
  }

  async connections(serverIds: readonly string[]): Promise<ConnectionRow[]> {
    if (!serverIds.length) return [];
    return this.db.query(`SELECT ${CONNECTION_COLUMNS} FROM ${CONNECTION_FROM} WHERE k."server_id" = ANY($1::uuid[]) ORDER BY k."created_at"`, [serverIds]);
  }

  /** The connection a person's calls use: the workspace's for a shared server, else their own. */
  async connectionFor(server: Pick<ServerRow, 'id' | 'sharing'>, userId: string, manager: EntityManager = this.db.manager): Promise<ConnectionRow | null> {
    const rows: ConnectionRow[] =
      server.sharing === 'shared'
        ? await manager.query(`SELECT ${CONNECTION_COLUMNS} FROM ${CONNECTION_FROM} WHERE k."server_id" = $1 AND k."owner_kind" = 'workspace'`, [server.id])
        : await manager.query(`SELECT ${CONNECTION_COLUMNS} FROM ${CONNECTION_FROM} WHERE k."server_id" = $1 AND k."owner_kind" = 'person' AND k."user_id" = $2`, [server.id, userId]);
    return rows[0] ?? null;
  }

  private seal(credentials: Credentials, aad: string): string {
    return this.sealer.seal(JSON.stringify(credentials), aad);
  }

  private open(sealed: string, aad: string): Credentials {
    return JSON.parse(this.sealer.openText(sealed, aad)) as Credentials;
  }

  private clientSecret(server: Pick<ServerRow, 'id' | 'oauth_client_secret_sealed'>): string | null {
    return server.oauth_client_secret_sealed ? this.sealer.openText(server.oauth_client_secret_sealed, `mcp-server:${server.id}:client-secret`) : null;
  }

  /** Seals a server's client secret, bound to its row. */
  sealClientSecret(serverId: string, secret: string | null): string | null {
    return secret ? this.sealer.seal(secret, `mcp-server:${serverId}:client-secret`) : null;
  }

  // --- talking to a server ----------------------------------------------------------------------

  private headersOf(server: Pick<ServerRow, 'key_header'>, credentials: Credentials | null): Record<string, string> {
    return credentials ? authHeaders(credentials, (key) => keyHeaders(server.key_header ?? DEFAULT_KEY_HEADER, key)) : {};
  }

  /**
   * A connection's credentials, refreshed first when its tokens are about to expire (or `force`,
   * after the server refused them). One refresh at a time per connection: the row is locked.
   */
  private async credentials(server: ServerRow, connectionId: string, force = false): Promise<Credentials> {
    // A refused refresh is marked once the lock is let go: a throw inside would roll the mark back.
    const outcome = await this.db.transaction(async (manager): Promise<{ credentials: Credentials } | { problem: string; mark: string | null }> => {
      const rows: ConnectionRow[] = await manager.query(`SELECT * FROM "mcp_server_connections" WHERE "id" = $1 FOR UPDATE`, [connectionId]);
      const row = rows[0];
      if (!row) return { problem: `Nobody is signed in to ${server.name} any more.`, mark: null };
      const credentials = this.open(row.credentials_sealed, `mcp-connection:${row.id}`);
      if (credentials.kind !== 'oauth') return { credentials };
      const due = force || (row.expires_at !== null && new Date(row.expires_at).getTime() - Date.now() < REFRESH_MARGIN_MS);
      if (!due) return { credentials };
      if (!credentials.refreshToken || !server.oauth?.client) return { problem: `The sign-in to ${server.name} expired.`, mark: 'The sign-in expired.' };
      try {
        const tokens = await refreshTokens(server.oauth, this.clientSecret(server), credentials.refreshToken, this.fetch());
        const next = credentialsOf(tokens, credentials);
        await manager.query(
          `UPDATE "mcp_server_connections" SET "credentials_sealed" = $2, "expires_at" = $3, "status" = 'connected', "status_message" = NULL, "updated_at" = now() WHERE "id" = $1`,
          [row.id, this.seal(next, `mcp-connection:${row.id}`), expiresAtOf(tokens)],
        );
        return { credentials: next };
      } catch (error) {
        this.logger.warn(`Custom plugin ${server.id}: a token refresh failed: ${error instanceof Error ? error.message : String(error)}`);
        return { problem: `The sign-in to ${server.name} needs to be done again.`, mark: 'The server refused to renew the sign-in.' };
      }
    });
    if ('credentials' in outcome) return outcome.credentials;
    if (outcome.mark) await this.markNeedsReconnect(this.db.manager, connectionId, outcome.mark);
    throw new ConnectionProblem('needs_sign_in', outcome.problem);
  }

  private async markNeedsReconnect(manager: EntityManager, connectionId: string, message: string): Promise<void> {
    await manager.query(`UPDATE "mcp_server_connections" SET "status" = 'needs_reconnect', "status_message" = $2, "updated_at" = now() WHERE "id" = $1`, [connectionId, message]);
  }

  /**
   * Runs `work` against the server with a connection's credentials (none for a server without
   * sign-ins). A 401 refreshes OAuth tokens once and tries again; then the connection needs a new
   * sign-in.
   */
  private async withConnection<T>(server: ServerRow, connection: Pick<ConnectionRow, 'id'> | null, work: (headers: Record<string, string>) => Promise<T>): Promise<T> {
    const attempt = async (force: boolean) => work(this.headersOf(server, connection ? await this.credentials(server, connection.id, force) : null));
    try {
      return await attempt(false);
    } catch (error) {
      if (!(error instanceof RemoteError) || (error.kind !== 'unauthorized' && error.kind !== 'forbidden')) throw this.problemOf(error, server);
      if (!connection) throw new ConnectionProblem('needs_sign_in', `${server.name} now asks for a sign-in.`);
      if (server.auth === 'oauth' && error.kind === 'unauthorized') {
        try {
          return await attempt(true);
        } catch (again) {
          if (!(again instanceof RemoteError) || (again.kind !== 'unauthorized' && again.kind !== 'forbidden')) throw this.problemOf(again, server);
        }
      }
      await this.markNeedsReconnect(this.db.manager, connection.id, server.auth === 'key' ? 'The server refused the key.' : 'The server refused the sign-in.');
      throw new ConnectionProblem('needs_sign_in', server.auth === 'key' ? `${server.name} refused the key.` : `The sign-in to ${server.name} needs to be done again.`);
    }
  }

  private problemOf(error: unknown, server: Pick<ServerRow, 'name'>): Error {
    if (error instanceof ConnectionProblem) return error;
    if (error instanceof RemoteError) return new ConnectionProblem(error.kind === 'refused_address' ? 'refused' : error.kind === 'unanswered' ? 'unanswered' : 'unreachable', error.message.replace(/^\S+ /, `${server.name} `));
    return error instanceof Error ? error : new Error(String(error));
  }

  /** Lists a server's tools with a connection (or none) and applies the listing. */
  async refreshWith(server: ServerRow, connection: Pick<ConnectionRow, 'id'> | null, options: { trusted?: boolean; rules?: ReadonlyMap<string, PluginRule | null>; reviewer?: string | null } = {}) {
    const listing = await this.withConnection(server, connection, (headers) => listRemoteTools({ url: server.url, headers, fetch: this.fetch() }));
    // A server's first listing starts its tools on their starting rules when the person who added it
    // sees it (at its add, or their own first sign-in); a first listing anyone else's sign-in brings,
    // as later ones, is new and waits for a review (P21b: "Add without seeing its tools").
    let trusted = options.trusted;
    if (trusted === undefined) {
      trusted = false;
      if (!server.tools_refreshed_at && connection) {
        const rows: Array<{ connected_by: string | null }> = await this.db.query(`SELECT "connected_by" FROM "mcp_server_connections" WHERE "id" = $1`, [connection.id]);
        trusted = !!rows[0]?.connected_by && rows[0].connected_by === server.created_by;
      }
    }
    return this.db.transaction((manager) =>
      this.tools.applyListing(manager, {
        serverId: server.id,
        connectionId: connection?.id ?? null,
        tools: listing.tools,
        trusted,
        rules: options.rules,
        reviewer: options.reviewer,
      }),
    );
  }

  /**
   * Refreshes a server's tools with every connection that is connected (or without one, for a
   * server without sign-ins). Answers how many listings worked; a connection the server refused
   * is marked to sign in again.
   */
  async refreshServer(serverId: string): Promise<{ listings: number; failed: number }> {
    const server = await this.server(serverId);
    if (!server || server.status !== 'active') return { listings: 0, failed: 0 };
    if (server.auth === 'none') {
      try {
        await this.refreshWith(server, null);
        return { listings: 1, failed: 0 };
      } catch (error) {
        this.logger.warn(`Custom plugin ${server.id}: listing its tools failed: ${error instanceof Error ? error.message : String(error)}`);
        return { listings: 0, failed: 1 };
      }
    }
    let listings = 0;
    let failed = 0;
    for (const connection of await this.connections([server.id])) {
      if (connection.status !== 'connected') continue;
      try {
        await this.refreshWith(server, connection);
        listings += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(`Custom plugin ${server.id}: listing its tools with connection ${connection.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { listings, failed };
  }

  /** Calls a tool with the person's connection (or the shared one, or none). */
  async call(server: ServerRow, connection: Pick<ConnectionRow, 'id'> | null, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult> {
    return this.withConnection(server, connection, (headers) => callRemoteTool({ url: server.url, headers, fetch: this.fetch() }, tool, args, signal));
  }

  /** A listing with credentials given directly: a key being checked, or a sign-in before the server is added. */
  async listWith(url: string, headers: Record<string, string>): Promise<Listing> {
    return listRemoteTools({ url, headers, fetch: this.fetch() });
  }

  // --- connections ------------------------------------------------------------------------------

  /** Keeps a connection (one per server for shared, one per person otherwise), its credentials sealed. */
  async upsertConnection(
    manager: EntityManager,
    server: Pick<ServerRow, 'id' | 'sharing'>,
    input: { userId: string; credentials: Credentials; expiresAt: Date | null; handle: string | null },
  ): Promise<string> {
    const ownerKind = connectionOwner(server.sharing);
    const existing = await this.connectionFor(server, input.userId, manager);
    const id = existing?.id ?? (await manager.query(`SELECT gen_random_uuid() AS "id"`))[0].id;
    const sealed = this.seal(input.credentials, `mcp-connection:${id}`);
    if (existing) {
      await manager.query(
        `UPDATE "mcp_server_connections" SET "credentials_sealed" = $2, "expires_at" = $3, "handle" = COALESCE($4, "handle"), "status" = 'connected', "status_message" = NULL, "connected_by" = $5, "updated_at" = now() WHERE "id" = $1`,
        [id, sealed, input.expiresAt, input.handle, input.userId],
      );
    } else {
      await manager.query(
        `INSERT INTO "mcp_server_connections" ("id", "server_id", "owner_kind", "user_id", "credentials_sealed", "expires_at", "handle", "connected_by") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, server.id, ownerKind, ownerKind === 'person' ? input.userId : null, sealed, input.expiresAt, input.handle, input.userId],
      );
    }
    return id;
  }

  /** Connects with a pasted key: it must list the server's tools first. */
  async connectWithKey(actor: Actor, server: ServerRow, key: string): Promise<string> {
    try {
      await this.listWith(server.url, keyHeaders(server.key_header ?? DEFAULT_KEY_HEADER, key));
    } catch (error) {
      throw this.keyRefusal(error, server.name);
    }
    const id = await this.db.transaction((manager) => this.upsertConnection(manager, server, { userId: actor.userId, credentials: { kind: 'key', key }, expiresAt: null, handle: null }));
    await this.refreshWith(server, { id }).catch((error: unknown) => this.logger.warn(`Custom plugin ${server.id}: listing after a key failed: ${String(error)}`));
    return id;
  }

  /** A key the server refused, or a server that couldn't be reached, as a 400 the form shows. */
  keyRefusal(error: unknown, name: string): Error {
    if (error instanceof RemoteError && (error.kind === 'unauthorized' || error.kind === 'forbidden')) return invalid(`${name} refused this key.`, { field: 'key', reason: 'key_refused' });
    if (error instanceof RemoteError) return invalid(error.message, { field: 'url', reason: error.kind });
    return error instanceof Error ? error : new Error(String(error));
  }

  /** Signs the caller out of a server: their own connection, or the workspace's for a shared one (owners and admins). */
  async disconnect(server: ServerRow, userId: string): Promise<boolean> {
    const connection = await this.connectionFor(server, userId);
    if (!connection) return false;
    await this.db.transaction(async (manager) => {
      // The server's row first, as every change of its tools takes it: two at once take turns, and never each wait for the other.
      await this.server(server.id, manager, true);
      await manager.query(`DELETE FROM "mcp_server_connections" WHERE "id" = $1`, [connection.id]);
      await this.tools.settleSeenBy(manager, server.id);
    });
    return true;
  }

  // --- OAuth sign-ins -----------------------------------------------------------------------------

  /** How a server signs people in, from a 401 it answered; null when it names nothing Otterflo can use. */
  async discover(url: string, challenge: Response | null): Promise<OAuthSetup | null> {
    try {
      return await discoverOAuth(url, challenge, this.fetch());
    } catch (error) {
      if (error instanceof OAuthSetupError) throw invalid(error.message, { field: 'url', reason: 'oauth' });
      return null;
    }
  }

  /** The 401 a server answers without a sign-in, for its sign-in's discovery; null when it answers without one. */
  async challengeOf(url: string): Promise<Response | null> {
    try {
      await this.listWith(url, {});
      return null;
    } catch (error) {
      if (error instanceof RemoteError) {
        if (error.kind === 'unauthorized') return error.challenge;
        if (error.kind === 'refused_address') throw invalid(error.message, { field: 'url', reason: 'private_address' });
      }
      return null;
    }
  }

  /** The server's sign-in setup with Otterflo registered (registering now, once, when it isn't yet). */
  private async registered(setup: OAuthSetup): Promise<{ setup: OAuthSetup; secret: string | null }> {
    if (setup.client && setup.client.redirectUri === this.redirectUri) return { setup, secret: null };
    if (!canRegister(setup)) throw invalid('This server’s sign-in doesn’t let new apps register, so Otterflo can’t sign in to it. Use a key if it offers one.', { reason: 'oauth_no_registration' });
    try {
      const client = await registerOtterflo(setup, this.redirectUri, this.fetch());
      return {
        setup: {
          ...setup,
          client: {
            clientId: client.client_id,
            redirectUri: this.redirectUri,
            tokenEndpointAuthMethod: client.token_endpoint_auth_method ?? null,
            registeredAt: new Date().toISOString(),
          },
        },
        secret: client.client_secret ?? null,
      };
    } catch (error) {
      if (error instanceof OAuthSetupError) throw invalid(error.message, { reason: 'oauth_no_registration' });
      throw invalid(`${new URL(setup.authorizationServer).host} didn’t let Otterflo register for its sign-in (${error instanceof Error ? error.message.slice(0, 200) : 'refused'}).`, { reason: 'oauth_registration_failed' });
    }
  }

  /** A sign-in's row, and where to send the browser. */
  private async beginRow(input: { workspaceId: string; serverId: string; url: string; userId: string; ownerKind: 'workspace' | 'person'; setup: OAuthSetup; secret: string | null }) {
    const state = randomBytes(24).toString('base64url');
    const begun = await beginSignIn(input.setup, input.secret, state);
    const id: string = (await this.db.query(`SELECT gen_random_uuid() AS "id"`))[0].id;
    await this.db.query(
      `INSERT INTO "mcp_server_sign_ins" ("id", "state", "workspace_id", "server_id", "url", "user_id", "owner_kind", "oauth", "client_secret_sealed", "code_verifier_sealed", "valid_until")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(mins => $11))`,
      [
        id,
        state,
        input.workspaceId,
        input.serverId,
        input.url,
        input.userId,
        input.ownerKind,
        JSON.stringify(input.setup),
        input.secret ? this.sealer.seal(input.secret, `mcp-sign-in:${id}:client-secret`) : null,
        this.sealer.seal(begun.codeVerifier, `mcp-sign-in:${id}:verifier`),
        SIGN_IN_MINUTES,
      ],
    );
    return { signInId: id, url: begun.url };
  }

  /** A sign-in to an added server: the caller's own connection, or the workspace's for a shared one. */
  async beginForServer(server: ServerRow, userId: string): Promise<{ signInId: string; url: string }> {
    let setup = server.oauth;
    if (!setup) {
      setup = await this.discover(server.url, await this.challengeOf(server.url));
      if (!setup) throw conflict(`${server.name} doesn’t say how to sign in to it.`, { reason: 'no_oauth' });
    }
    let secret = this.clientSecret(server);
    if (!setup.client || setup.client.redirectUri !== this.redirectUri) {
      const registered = await this.registered(setup);
      setup = registered.setup;
      secret = registered.secret;
      await this.db.query(`UPDATE "mcp_servers" SET "oauth" = $2, "oauth_client_secret_sealed" = $3, "updated_at" = now() WHERE "id" = $1`, [
        server.id,
        JSON.stringify(setup),
        this.sealClientSecret(server.id, secret),
      ]);
    }
    return this.beginRow({ workspaceId: server.workspace_id, serverId: server.id, url: server.url, userId, ownerKind: connectionOwner(server.sharing), setup, secret });
  }

  /**
   * The browser's return from a server's sign-in (public: the state is the only authority). Trades
   * the code for tokens, once: they become the caller's connection (the workspace's for a shared
   * server) and the server's tools are listed with it. Answers where to send the browser.
   */
  async callback(query: { state?: string; code?: string; error?: string; error_description?: string; iss?: string }): Promise<string> {
    const state = typeof query.state === 'string' ? query.state : '';
    const rows: Array<{
      id: string;
      workspace_id: string;
      server_id: string;
      url: string;
      user_id: string;
      oauth: OAuthSetup;
      client_secret_sealed: string | null;
      code_verifier_sealed: string;
      status: string;
      valid_until: Date;
      slug: string;
    }> = state
      ? await this.db.query(
          `SELECT g.*, w."slug" FROM "mcp_server_sign_ins" g JOIN "workspaces" w ON w."id" = g."workspace_id" WHERE g."state" = $1`,
          [state],
        )
      : [];
    const row = rows[0];
    // Taken once: a second return with the same state finds it no longer pending.
    const claimed = row ? await this.db.query(`UPDATE "mcp_server_sign_ins" SET "status" = 'done' WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`, [row.id]) : [];
    if (!row || !(Array.isArray(claimed[0]) ? claimed[0] : claimed).length) throw notFound('This sign-in link is not valid.');
    const server = await this.server(row.server_id);
    if (!server) throw notFound('This sign-in link is not valid.');
    // The tab lands on the plugin's page either way; the page that started the sign-in reads the result.
    const back = (status: 'connected' | 'failed', message: string | null) =>
      `${customPluginUrl(this.env.WEB_URL, row.slug, server)}?${new URLSearchParams({ signIn: status, ...(message ? { message } : {}) })}`;
    const fail = async (message: string) => {
      await this.db.query(`UPDATE "mcp_server_sign_ins" SET "status" = 'failed', "error" = $2 WHERE "id" = $1`, [row.id, message]);
      return back('failed', message);
    };
    if (new Date(row.valid_until).getTime() < Date.now()) return fail('The sign-in took too long. Try again.');
    if (query.error) return fail(query.error === 'access_denied' ? 'The sign-in was canceled.' : `The server said no (${String(query.error_description ?? query.error).slice(0, 200)}).`);
    if (typeof query.code !== 'string' || !query.code) return fail('The server sent no sign-in code back.');
    let tokens;
    try {
      const secret = row.client_secret_sealed ? this.sealer.openText(row.client_secret_sealed, `mcp-sign-in:${row.id}:client-secret`) : null;
      const codeVerifier = this.sealer.openText(row.code_verifier_sealed, `mcp-sign-in:${row.id}:verifier`);
      tokens = await finishSignIn(row.oauth, secret, { code: query.code, codeVerifier, iss: query.iss }, this.fetch());
    } catch (error) {
      this.logger.warn(`Custom plugin sign-in ${row.id}: the code exchange failed: ${error instanceof Error ? error.message : String(error)}`);
      return fail('The server didn’t accept the sign-in. Try again.');
    }
    const credentials = credentialsOf(tokens);
    const handle = handleOf(tokens);
    const expiresAt = expiresAtOf(tokens);
    const connectionId = await this.db.transaction(async (manager) => {
      const id = await this.upsertConnection(manager, server, { userId: row.user_id, credentials, expiresAt, handle });
      await manager.query(`UPDATE "mcp_server_sign_ins" SET "status" = 'used', "handle" = $2 WHERE "id" = $1`, [row.id, handle]);
      return id;
    });
    // Its tools as this sign-in sees them: on connect (contracts: custom plugins, "Tools").
    await this.refreshWith(server, { id: connectionId }).catch((error: unknown) =>
      this.logger.warn(`Custom plugin ${server.id}: listing after a sign-in failed: ${error instanceof Error ? error.message : String(error)}`),
    );
    return back('connected', null);
  }

  /** A sign-in, for the person who started it. */
  async signIn(actor: Actor, signInId: string): Promise<SignInView> {
    const row = await this.signInRow(signInId);
    if (!row || row.user_id !== actor.userId) throw notFound('Sign-in not found.');
    return { id: row.id, status: row.status, serverId: row.server_id, url: row.url, handle: row.handle, error: row.error };
  }

  private async signInRow(signInId: string) {
    if (!isUuid(signInId)) return null;
    const rows: Array<{ id: string; server_id: string; url: string; user_id: string; status: SignInView['status']; handle: string | null; error: string | null }> = await this.db.query(
      `SELECT "id", "server_id", "url", "user_id", "status", "handle", "error" FROM "mcp_server_sign_ins" WHERE "id" = $1`,
      [signInId],
    );
    return rows[0] ?? null;
  }

  /** Sign-ins past their time go (the hourly sweep). */
  async sweepSignIns(): Promise<number> {
    const rows: Array<{ id: string }> = await this.db.query(`DELETE FROM "mcp_server_sign_ins" WHERE "valid_until" < now() - interval '1 day' RETURNING "id"`);
    return (Array.isArray(rows[0]) ? (rows[0] as unknown as Array<{ id: string }>) : rows).length;
  }

  /** 403 unless the person may sign in to this server's connection. */
  assertMayConnect(server: ServerRow, role: 'owner' | 'admin' | 'member', userId: string): void {
    if (server.sharing === 'only_me' && server.owner_user_id !== userId) throw forbidden('Only its person signs in to this plugin.');
    if (server.sharing === 'shared' && role === 'member' && server.created_by !== userId) {
      throw forbidden('Only owners and admins sign in for a plugin shared with the team.');
    }
  }
}
