import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import {
  allowedIn,
  isPolicyKey,
  isPolicyMode,
  keysToSeed,
  mergeTools,
  PolicyInputError,
  policyOf,
  type PolicyMode,
  type PolicyRow,
  PolicySnapshot,
  type PolicyTool,
  type PolicyTools,
  readTools,
  toolCounts,
  type ToolPolicy,
} from '../lib/policy.js';

/** What a source says of one of its apps, for the policy page. */
export interface PolicySourceApp {
  key: string;
  name: string;
  kind: 'app' | 'custom';
  /** Its accounts (or connections) not disconnected: paused while it isn't allowed. */
  accounts: number;
  /** The teams that use it, by name. */
  teams: string[];
}

/** A request to allow an app ("Asked for"), as its source shows it. */
export type PolicyRequest = Record<string, unknown> & { id: string; key: string };

/**
 * Where policy keys come from (contracts/plugins.md, "Workspace policy"): the plugins module
 * answers for catalog providers, the custom servers' module for `mcp:<serverId>`. The policy
 * itself never reads which a key is.
 */
export interface PolicyKeySource {
  /** Whether this source answers for a key. */
  owns(key: string): boolean;
  /** Keys in use in a workspace (an account connected, a server added): switching to `approved` keeps them allowed. */
  inUse(workspaceId: string): Promise<string[]>;
  /** The page's facts of the keys given (all owned by this source); a key it doesn't know is left out. */
  apps(workspaceId: string, keys: readonly string[]): Promise<PolicySourceApp[]>;
  /** An app's name and tools (null tools: they can't be listed now); null for a key it doesn't know. */
  describe(workspaceId: string, key: string): Promise<{ name: string; kind: 'app' | 'custom'; tools: PolicyTool[] | null } | null>;
  /** Open requests to allow its apps, for owners and admins. */
  requests?(actor: Actor, workspaceId: string): Promise<PolicyRequest[]>;
  /** The key a request of this source asks for; null when the request isn't one of its own. */
  requestKey?(actor: Actor, workspaceId: string, requestId: string): Promise<string | null>;
  /** After a request of this source is approved and its key allowed: what the source itself marks (a custom plugin goes active). */
  approved?(actor: Actor, workspaceId: string, key: string, requestId: string): Promise<void>;
  /** After an app's locks and floors changed, in their transaction: what that changed for each of its plugins is kept with them ("What changed"). */
  toolsChanged?(manager: EntityManager, change: PolicyToolsChange): Promise<void>;
}

/** What `PUT …/plugin-policy/apps/:key` changed of an app's locks and floors. */
export interface PolicyToolsChange {
  workspaceId: string;
  key: string;
  before: PolicyTools;
  after: PolicyTools;
  /** The app's tools; null when they can't be listed now. */
  tools: PolicyTool[] | null;
  /** The owner or admin who changed them. */
  userId: string;
}

/** An app on the policy page (`GET …/plugin-policy`, `PUT …/plugin-policy/apps/:key`). */
export interface PolicyAppView extends PolicySourceApp {
  allowed: boolean;
  tools: PolicyTools;
  locked: number;
  floors: number;
}

export interface PolicyView {
  mode: PolicyMode;
  allowLocal: boolean;
  apps: PolicyAppView[];
  requests: PolicyRequest[];
}

interface SettingsRow {
  mode: PolicyMode;
  allow_local: boolean;
}

const rowOf = (raw: { key: string; allowed: boolean; tools: unknown }): PolicyRow => ({ key: raw.key, allowed: raw.allowed, tools: readTools(raw.tools) });

/**
 * A workspace's plugin policy (contracts/plugins.md, "Workspace policy"): any plugin or only
 * approved ones, which apps teams can use, and per tool a lock or a floor no account can loosen.
 * Key-agnostic: catalog providers and custom servers alike. Other modules check calls with
 * `snapshot` (one read, many checks) or `isAllowed` / `toolPolicy` / `apply`.
 */
@Injectable()
export class PluginPolicyService {
  private readonly sources: PolicyKeySource[] = [];

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  /** A module that owns keys adds itself here (at its start). */
  register(source: PolicyKeySource): void {
    if (!this.sources.includes(source)) this.sources.push(source);
  }

  private sourceOf(key: string): PolicyKeySource | null {
    return this.sources.find((source) => source.owns(key)) ?? null;
  }

  // --- reading, for every module ----------------------------------------------------------------

  async settings(workspaceId: string, manager: EntityManager = this.db.manager): Promise<{ mode: PolicyMode; allowLocal: boolean }> {
    const rows: SettingsRow[] = await manager.query(`SELECT "mode", "allow_local" FROM "workspace_plugin_settings" WHERE "workspace_id" = $1`, [workspaceId]);
    const row = rows[0];
    return { mode: row && isPolicyMode(row.mode) ? row.mode : 'any', allowLocal: row ? row.allow_local !== false : true };
  }

  async mode(workspaceId: string): Promise<PolicyMode> {
    return (await this.settings(workspaceId)).mode;
  }

  /** The workspace's policy, read once: then any number of checks. */
  async snapshot(workspaceId: string, manager: EntityManager = this.db.manager): Promise<PolicySnapshot> {
    const [settings, rows] = await Promise.all([
      this.settings(workspaceId, manager),
      manager.query(`SELECT "key", "allowed", "tools" FROM "plugin_policies" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ key: string; allowed: boolean; tools: unknown }>>,
    ]);
    return new PolicySnapshot(settings.mode, rows.map(rowOf), settings.allowLocal);
  }

  private async row(workspaceId: string, key: string, manager: EntityManager = this.db.manager): Promise<PolicyRow | null> {
    const rows: Array<{ key: string; allowed: boolean; tools: unknown }> = await manager.query(
      `SELECT "key", "allowed", "tools" FROM "plugin_policies" WHERE "workspace_id" = $1 AND "key" = $2`,
      [workspaceId, key],
    );
    return rows[0] ? rowOf(rows[0]) : null;
  }

  async isAllowed(workspaceId: string, key: string): Promise<boolean> {
    const [mode, row] = await Promise.all([this.mode(workspaceId), this.row(workspaceId, key)]);
    return allowedIn(mode, row);
  }

  async toolPolicy(workspaceId: string, key: string, api: string): Promise<ToolPolicy | null> {
    return policyOf((await this.row(workspaceId, key))?.tools, api);
  }

  /** An app's locks and floors, by tool. */
  async tools(workspaceId: string, key: string, manager?: EntityManager): Promise<PolicyTools> {
    return (await this.row(workspaceId, key, manager))?.tools ?? {};
  }

  /** A call's rule under the policy: a lock's rule, or the stricter of the account's and a floor's (then settleRule as before). */
  async apply(workspaceId: string, key: string, api: string, rule: PluginRule): Promise<{ rule: PluginRule; policy: ToolPolicy | null }> {
    return new PolicySnapshot('any', [(await this.row(workspaceId, key)) ?? { key, allowed: true, tools: {} }]).apply(key, api, rule);
  }

  // --- the policy page ----------------------------------------------------------------------------

  /**
   * `GET …/plugin-policy`: the mode, local servers, the apps in use or with a row, and the requests
   * to allow an app that isn't. Members get the mode and the local servers' switch only.
   */
  async view(actor: Actor, workspaceId: string): Promise<PolicyView> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const snapshot = await this.snapshot(ws);
    if (membership.role === 'member') return { mode: snapshot.mode, allowLocal: snapshot.allowLocal, apps: [], requests: [] };
    const inUse = (await Promise.all(this.sources.map((source) => source.inUse(ws).catch(() => [])))).flat();
    const keys = [...new Set([...snapshot.rows().map((row) => row.key), ...inUse])];
    const apps = await this.appsOf(ws, keys, snapshot);
    const requests = (await Promise.all(this.sources.map((source) => (source.requests ? source.requests(actor, ws).catch(() => []) : Promise.resolve([])))))
      .flat()
      .filter((request) => !snapshot.isAllowed(request.key));
    return { mode: snapshot.mode, allowLocal: snapshot.allowLocal, apps, requests };
  }

  private async appsOf(ws: string, keys: readonly string[], snapshot: PolicySnapshot): Promise<PolicyAppView[]> {
    const facts = new Map<string, PolicySourceApp>();
    for (const source of this.sources) {
      const mine = keys.filter((key) => source.owns(key));
      if (!mine.length) continue;
      for (const app of await source.apps(ws, mine).catch(() => [])) facts.set(app.key, app);
    }
    const views = keys.map((key): PolicyAppView => {
      const app = facts.get(key) ?? { key, name: key, kind: key.startsWith('mcp:') ? ('custom' as const) : ('app' as const), accounts: 0, teams: [] };
      const tools = snapshot.tools(key);
      return { ...app, allowed: snapshot.isAllowed(key), tools, ...toolCounts(tools) };
    });
    // Allowed first, then by name.
    return views.sort((a, b) => Number(b.allowed) - Number(a.allowed) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
  }

  /** The page's row of one app. */
  async app(actor: Actor, workspaceId: string, key: string): Promise<PolicyAppView> {
    const membership = await this.access.requireAdmin(actor, workspaceId, 'see the workspace’s plugin policy');
    const ws = membership.workspace.id;
    return (await this.appsOf(ws, [key], await this.snapshot(ws)))[0]!;
  }

  // --- changing -----------------------------------------------------------------------------------

  /** Owners and admins, signed in: agents and keys never change the policy. */
  private async writer(actor: Actor, workspaceId: string): Promise<string> {
    const membership = await this.access.requireAdmin(actor, workspaceId, 'change the workspace’s plugin policy');
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Only a signed-in owner or admin changes the plugin policy.');
    return membership.workspace.id;
  }

  /**
   * `PUT …/plugin-policy/mode` `{ mode?, allowLocal? }`. Switching to `approved` allows every key in
   * use first, so nothing in use stops; an app turned off stays off.
   */
  async setMode(actor: Actor, workspaceId: string, input: { mode?: unknown; allowLocal?: unknown }): Promise<PolicyView> {
    const ws = await this.writer(actor, workspaceId);
    if (input.mode === undefined && input.allowLocal === undefined) throw invalid('Send mode, allowLocal or both.');
    if (input.mode !== undefined && !isPolicyMode(input.mode)) throw invalid('mode is "any" or "approved".', { field: 'mode' });
    if (input.allowLocal !== undefined && typeof input.allowLocal !== 'boolean') throw invalid('allowLocal is true or false.', { field: 'allowLocal' });
    const inUse = input.mode === 'approved' ? (await Promise.all(this.sources.map((source) => source.inUse(ws)))).flat() : [];
    let changed = false;
    await this.db.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`plugin-policy:${ws}`]);
      const before = await this.settings(ws, manager);
      const mode = (input.mode as PolicyMode | undefined) ?? before.mode;
      const allowLocal = (input.allowLocal as boolean | undefined) ?? before.allowLocal;
      changed = mode !== before.mode;
      if (mode === 'approved' && before.mode !== 'approved') {
        const rows: Array<{ key: string }> = await manager.query(`SELECT "key" FROM "plugin_policies" WHERE "workspace_id" = $1`, [ws]);
        const seed = keysToSeed(inUse, rows);
        if (seed.length) {
          await manager.query(
            `INSERT INTO "plugin_policies" ("workspace_id", "key", "allowed", "updated_by") SELECT $1, unnest($2::text[]), true, $3 ON CONFLICT DO NOTHING`,
            [ws, seed, actor.userId],
          );
        }
      }
      await manager.query(
        `INSERT INTO "workspace_plugin_settings" ("workspace_id", "mode", "allow_local", "updated_by") VALUES ($1, $2, $3, $4)
         ON CONFLICT ("workspace_id") DO UPDATE SET "mode" = EXCLUDED."mode", "allow_local" = EXCLUDED."allow_local", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`,
        [ws, mode, allowLocal, actor.userId],
      );
    });
    if (changed) await this.agentFiles.touch(ws, 'everyone', 'plugin_changed');
    return this.view(actor, ws);
  }

  /**
   * `PUT …/plugin-policy/apps/:key` `{ allowed?, tools? }`: whether teams can use the app, and its
   * tools' locks and floors (null puts one back to "Teams decide").
   */
  async setApp(actor: Actor, workspaceId: string, key: string, input: { allowed?: unknown; tools?: unknown }): Promise<PolicyAppView> {
    const ws = await this.writer(actor, workspaceId);
    if (!isPolicyKey(key)) throw notFound('No such app.');
    if (input.allowed === undefined && input.tools === undefined) throw invalid('Send allowed, tools or both.');
    if (input.allowed !== undefined && typeof input.allowed !== 'boolean') throw invalid('allowed is true or false.', { field: 'allowed' });
    const source = this.sourceOf(key);
    const described = source ? await source.describe(ws, key) : null;
    if (!described) throw notFound('No such app.');
    await this.db.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`plugin-policy:${ws}`]);
      const { mode } = await this.settings(ws, manager);
      const row = await this.row(ws, key, manager);
      let tools = row?.tools ?? {};
      if (input.tools !== undefined) {
        try {
          tools = mergeTools(tools, input.tools, described.tools);
        } catch (error) {
          if (error instanceof PolicyInputError) throw invalid(error.message, { field: 'tools' });
          throw error;
        }
      }
      // A first row keeps what the mode said: setting tool rules alone never approves an app.
      const allowed = (input.allowed as boolean | undefined) ?? allowedIn(mode, row);
      await manager.query(
        `INSERT INTO "plugin_policies" ("workspace_id", "key", "allowed", "tools", "updated_by") VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("workspace_id", "key") DO UPDATE SET "allowed" = EXCLUDED."allowed", "tools" = EXCLUDED."tools", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`,
        [ws, key, allowed, JSON.stringify(tools), actor.userId],
      );
      if (input.tools !== undefined) await source?.toolsChanged?.(manager, { workspaceId: ws, key, before: row?.tools ?? {}, after: tools, tools: described.tools, userId: actor.userId });
    });
    await this.agentFiles.touch(ws, 'everyone', 'plugin_changed');
    return this.app(actor, ws, key);
  }

  /** Allows a key (approving a request): the row says yes, its tools kept. */
  async allow(actor: Actor, workspaceId: string, key: string): Promise<PolicyAppView> {
    return this.setApp(actor, workspaceId, key, { allowed: true });
  }

  /**
   * `POST …/plugin-policy/requests/:requestId/approve`: the app a request asks for is allowed
   * (contracts/plugins.md, "Workspace policy"). The request stays for its Inbox item until the app
   * is connected or marked done.
   */
  async approveRequest(actor: Actor, workspaceId: string, requestId: string): Promise<PolicyAppView> {
    const ws = await this.writer(actor, workspaceId);
    for (const source of this.sources) {
      const key = source.requestKey ? await source.requestKey(actor, ws, requestId) : null;
      if (!key) continue;
      const app = await this.allow(actor, ws, key);
      await source.approved?.(actor, ws, key, requestId);
      return app;
    }
    throw notFound('Request not found.');
  }
}
