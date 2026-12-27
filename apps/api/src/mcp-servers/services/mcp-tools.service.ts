import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { invalid } from '../../common/lib/errors.js';
import { isPluginRule, type PluginRule } from '../../plugins/lib/abilities.js';
import { type KeptTool, type ListedTool, planListing, type SeenBy, startingRule, toolKind, type ToolKind, toolRule, type ToolState } from '../lib/tools.js';

/** A tool row as the service reads it. */
export interface ToolRow {
  server_id: string;
  name: string;
  title: string | null;
  description: string;
  input_schema: Record<string, unknown>;
  annotations: KeptTool['annotations'];
  hash: string;
  state: ToolState;
  seen_by: SeenBy;
  rule: PluginRule | null;
  warning: string | null;
  first_seen_at: Date;
  changed_at: Date;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | null;
}

/** A tool on a custom plugin's page (P22), and as the agent tools read it. */
export interface ToolView {
  name: string;
  title: string | null;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: KeptTool['annotations'];
  /** "Reads", "Changes" or "Deletes". */
  kind: ToolKind;
  state: ToolState;
  seenBy: SeenBy;
  /** The rule a call meets now: Off while it waits for a review. */
  rule: PluginRule;
  /** Someone set its rule (else its starting rule). */
  ruleSet: boolean;
  /** The rule it starts with, from what it says it does. */
  startingRule: PluginRule;
  /** Why it reads like instructions to an agent; null when nothing flags. */
  reason: string | null;
  firstSeenAt: string;
  changedAt: string;
  reviewedBy: { userId: string; name: string } | null;
  reviewedAt: string | null;
}

export function toolView(row: ToolRow): ToolView {
  return {
    name: row.name,
    title: row.title,
    description: row.description,
    inputSchema: row.input_schema ?? {},
    annotations: row.annotations ?? {},
    kind: toolKind(row.annotations),
    state: row.state,
    seenBy: row.seen_by,
    rule: toolRule({ state: row.state, rule: row.rule, annotations: row.annotations }),
    ruleSet: !!row.rule,
    startingRule: startingRule(row.annotations),
    reason: row.warning,
    firstSeenAt: new Date(row.first_seen_at).toISOString(),
    changedAt: new Date(row.changed_at).toISOString(),
    reviewedBy: row.reviewed_by ? { userId: row.reviewed_by, name: row.reviewed_by_name ?? '' } : null,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
  };
}

/** `{ [tool]: Rule }` from a body, each a known rule (null clears with `allowNull`). */
export function parseToolRules(raw: unknown, field: string, allowNull: boolean): Map<string, PluginRule | null> {
  if (raw === undefined) return new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid(`${field} is an object of tool and rule.`, { field });
  const out = new Map<string, PluginRule | null>();
  for (const [name, rule] of Object.entries(raw as Record<string, unknown>)) {
    if (rule === null && allowNull) out.set(name, null);
    else if (isPluginRule(rule)) out.set(name, rule);
    else throw invalid(`${name}: a rule is allowed, needs_approval, ask or off.`, { field });
  }
  if (out.size > 500) throw invalid('Too many tools at once.', { field });
  return out;
}

/**
 * A custom plugin's tools (contracts: custom plugins, "Tools"): what each listing changes, which
 * tools only some people see, reviews and rules. Talks to no server: McpConnectionsService lists.
 */
@Injectable()
export class McpToolsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async rows(serverId: string, manager: EntityManager = this.db.manager, hold = false): Promise<ToolRow[]> {
    return manager.query(
      `SELECT t.*, u."name" AS "reviewed_by_name" FROM "mcp_server_tools" t LEFT JOIN "users" u ON u."id" = t."reviewed_by"
        WHERE t."server_id" = $1 ORDER BY (t."state" = 'active') DESC, lower(t."name")${hold ? ' FOR UPDATE OF t' : ''}`,
      [serverId],
    );
  }

  /** Whoever changes a plugin's tools holds its row first: two changes at once then take turns, and neither waits for a tool the other has. */
  private async hold(manager: EntityManager, serverId: string): Promise<void> {
    await manager.query(`SELECT 1 FROM "mcp_servers" WHERE "id" = $1 FOR NO KEY UPDATE`, [serverId]);
  }

  async views(serverId: string): Promise<ToolView[]> {
    return (await this.rows(serverId)).map(toolView);
  }

  /** Tools of several servers at once, by server. */
  async viewsOf(serverIds: readonly string[]): Promise<Map<string, ToolView[]>> {
    const map = new Map<string, ToolView[]>();
    if (!serverIds.length) return map;
    const rows: ToolRow[] = await this.db.query(
      `SELECT t.*, u."name" AS "reviewed_by_name" FROM "mcp_server_tools" t LEFT JOIN "users" u ON u."id" = t."reviewed_by"
        WHERE t."server_id" = ANY($1::uuid[]) ORDER BY lower(t."name")`,
      [serverIds],
    );
    for (const row of rows) {
      const list = map.get(row.server_id) ?? [];
      list.push(toolView(row));
      map.set(row.server_id, list);
    }
    return map;
  }

  /** How many tools each server has, and how many wait for a review. */
  async counts(serverIds: readonly string[]): Promise<Map<string, { total: number; active: number; review: number }>> {
    const map = new Map<string, { total: number; active: number; review: number }>();
    if (!serverIds.length) return map;
    const rows: Array<{ server_id: string; total: number; active: number }> = await this.db.query(
      `SELECT "server_id", count(*)::int AS "total", count(*) FILTER (WHERE "state" = 'active')::int AS "active"
         FROM "mcp_server_tools" WHERE "server_id" = ANY($1::uuid[]) GROUP BY "server_id"`,
      [serverIds],
    );
    for (const row of rows) map.set(row.server_id, { total: row.total, active: row.active, review: row.total - row.active });
    return map;
  }

  /**
   * What one listing changes (lib/tools.ts, planListing), in `manager`'s transaction. `trusted`:
   * the listing the person adding the server saw, or the first one of a server with no tools yet
   * that they added while seeing them. `rules`: rules they set as they added it (suspicious tools
   * they turned on count as read: `reviewer` set). `connectionId`: whose listing it is (null for a
   * server without sign-ins). Tools that no connection lists any more go.
   */
  async applyListing(
    manager: EntityManager,
    input: { serverId: string; connectionId: string | null; tools: readonly ListedTool[]; trusted: boolean; rules?: ReadonlyMap<string, PluginRule | null>; reviewer?: string | null },
  ): Promise<{ added: string[]; changed: string[]; suspicious: string[] }> {
    await this.hold(manager, input.serverId);
    const kept = new Map((await this.rows(input.serverId, manager)).map((row) => [row.name, { hash: row.hash, state: row.state }]));
    const plan = planListing(kept, input.tools, input.trusted);
    const added: string[] = [];
    const changed: string[] = [];
    const suspicious: string[] = [];
    for (const step of plan) {
      const rule = input.rules?.get(step.name);
      let state = step.state;
      let reviewed = false;
      // A suspicious tool the person adding the server read and turned on (P21: "Off until you've read it").
      if (state === 'suspicious' && input.trusted && input.reviewer && rule && rule !== 'off') {
        state = 'active';
        reviewed = true;
      }
      if (step.change === 'same') continue;
      if (state === 'suspicious') suspicious.push(step.name);
      if (step.change === 'insert') {
        added.push(step.name);
        await manager.query(
          `INSERT INTO "mcp_server_tools" ("server_id", "name", "title", "description", "input_schema", "annotations", "hash", "state", "rule", "warning", "reviewed_by", "reviewed_at")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CASE WHEN $11::uuid IS NULL THEN NULL ELSE now() END)`,
          [
            input.serverId,
            step.name,
            step.tool.title,
            step.tool.description,
            JSON.stringify(step.tool.inputSchema),
            JSON.stringify(step.tool.annotations),
            step.hash,
            state,
            rule ?? null,
            step.warning,
            reviewed ? input.reviewer : null,
          ],
        );
      } else {
        changed.push(step.name);
        await manager.query(
          `UPDATE "mcp_server_tools" SET "title" = $3, "description" = $4, "input_schema" = $5, "annotations" = $6, "hash" = $7, "state" = $8, "warning" = $9, "changed_at" = now()
            WHERE "server_id" = $1 AND "name" = $2`,
          [input.serverId, step.name, step.tool.title, step.tool.description, JSON.stringify(step.tool.inputSchema), JSON.stringify(step.tool.annotations), step.hash, state, step.warning],
        );
      }
    }
    const names = input.tools.map((tool) => tool.name);
    if (input.connectionId) {
      await manager.query(`UPDATE "mcp_server_connections" SET "tools" = $2, "tools_refreshed_at" = now() WHERE "id" = $1`, [input.connectionId, names]);
      await this.settleSeenBy(manager, input.serverId);
    } else {
      // A server without sign-ins: its one listing is the whole list.
      await manager.query(`DELETE FROM "mcp_server_tools" WHERE "server_id" = $1 AND NOT ("name" = ANY($2::text[]))`, [input.serverId, names]);
      await manager.query(`UPDATE "mcp_server_tools" SET "seen_by" = 'all' WHERE "server_id" = $1`, [input.serverId]);
    }
    await manager.query(`UPDATE "mcp_servers" SET "tools_refreshed_at" = now() WHERE "id" = $1`, [input.serverId]);
    return { added, changed, suspicious };
  }

  /**
   * `seen_by` from the connections' listings: `all` when every connection that has listed lists it,
   * else `some`. A tool none of them lists any more goes.
   */
  async settleSeenBy(manager: EntityManager, serverId: string): Promise<void> {
    const connections: Array<{ tools: string[] }> = await manager.query(
      `SELECT "tools" FROM "mcp_server_connections" WHERE "server_id" = $1 AND "tools_refreshed_at" IS NOT NULL`,
      [serverId],
    );
    if (!connections.length) return;
    const counts = new Map<string, number>();
    for (const connection of connections) for (const name of new Set(connection.tools)) counts.set(name, (counts.get(name) ?? 0) + 1);
    const all = [...counts].filter(([, count]) => count === connections.length).map(([name]) => name);
    const some = [...counts].filter(([, count]) => count < connections.length).map(([name]) => name);
    await manager.query(`DELETE FROM "mcp_server_tools" WHERE "server_id" = $1 AND NOT ("name" = ANY($2::text[]))`, [serverId, [...counts.keys()]]);
    await manager.query(`UPDATE "mcp_server_tools" SET "seen_by" = 'all' WHERE "server_id" = $1 AND "name" = ANY($2::text[])`, [serverId, all]);
    await manager.query(`UPDATE "mcp_server_tools" SET "seen_by" = 'some' WHERE "server_id" = $1 AND "name" = ANY($2::text[])`, [serverId, some]);
  }

  /** A review (P22's Review): each named tool takes its rule and is active again. */
  async review(serverId: string, rules: ReadonlyMap<string, PluginRule | null>, reviewer: string): Promise<void> {
    const known = new Set((await this.rows(serverId)).map((row) => row.name));
    for (const name of rules.keys()) if (!known.has(name)) throw invalid(`This plugin has no tool ${name}.`, { field: 'tools' });
    await this.db.transaction(async (manager) => {
      await this.hold(manager, serverId);
      for (const [name, rule] of rules) {
        await manager.query(
          `UPDATE "mcp_server_tools" SET "state" = 'active', "rule" = $3, "reviewed_by" = $4, "reviewed_at" = now() WHERE "server_id" = $1 AND "name" = $2`,
          [serverId, name, rule, reviewer],
        );
      }
    });
  }

  /** Rules set on tools (PATCH's `toolRules`); null puts a tool back on its starting rule. A tool waiting for a review keeps waiting. */
  async setRules(manager: EntityManager, serverId: string, rules: ReadonlyMap<string, PluginRule | null>): Promise<void> {
    const rows = await this.rows(serverId, manager);
    for (const [name, rule] of rules) {
      const row = rows.find((candidate) => candidate.name === name);
      if (!row) throw invalid(`This plugin has no tool ${name}.`, { field: 'toolRules' });
      // A rule that is the tool's starting one anyway is dropped, so it follows what the tool says it does.
      const kept = rule === startingRule(row.annotations) ? null : rule;
      await manager.query(`UPDATE "mcp_server_tools" SET "rule" = $3 WHERE "server_id" = $1 AND "name" = $2`, [serverId, name, kept]);
    }
  }
}
