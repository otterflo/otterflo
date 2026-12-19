// The Auto-by-default data migration (1796605000000-AutoByDefault, contracts/agent-runs.md, "Run
// modes"): what was saved at the old defaults moves to Auto, and what an admin or a person chose
// stays, Off and stricter rules above all. Run again on the migrated database: it changes nothing
// the second time, and `down` puts back what it moved.
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AutoByDefault1796605000000 } from '../src/database/migrations/1796605000000-AutoByDefault.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

describe('auto by default: the data migration (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let dana: Awaited<ReturnType<TestApp['signUp']>>;
  let acme: string;
  let capped: string;
  let ops: string;
  const ids: Record<string, string> = {};

  const rule = async (workspaceId: string, tool: string, userId: string | null = null) =>
    (await t.db.query(`SELECT rule FROM tool_rules WHERE workspace_id = $1 AND tool = $2 AND user_id IS NOT DISTINCT FROM $3`, [workspaceId, tool, userId])).rows[0]?.rule as
      | string
      | undefined;
  const modeOf = async (table: 'routines' | 'agent_connections', id: string) => (await t.db.query(`SELECT mode FROM ${table} WHERE id = $1`, [id])).rows[0].mode as string;
  const pluginRules = async (id: string) => (await t.db.query(`SELECT rules FROM plugin_accounts WHERE id = $1`, [id])).rows[0].rules as Json;
  const logged = async () => (await t.db.query(`SELECT kind, ref, before, after FROM auto_default_changes ORDER BY id`)).rows as Json[];
  const migrate = async (direction: 'up' | 'down') => {
    const runner = t.app.get(DataSource).createQueryRunner();
    try {
      await new AutoByDefault1796605000000()[direction](runner);
    } finally {
      await runner.release();
    }
  };

  const setRule = (workspaceId: string, tool: string, value: string, userId: string | null = null) =>
    t.db.query(`INSERT INTO tool_rules (workspace_id, user_id, tool, rule) VALUES ($1, $2, $3, $4)`, [workspaceId, userId, tool, value]);
  const routine = async (workspaceId: string, name: string, mode: string) => {
    const team = (await t.db.query(`SELECT id FROM teams WHERE workspace_id = $1 ORDER BY created_at LIMIT 1`, [workspaceId])).rows[0].id as string;
    const id = randomUUID();
    await t.db.query(
      `INSERT INTO routines (id, workspace_id, name, team_id, owner_id, agent, instruction, triggers, mode) VALUES ($1, $2, $3, $4, $5, $6, 'Write the Monday report.', '[]', $7)`,
      [id, workspaceId, name, team, alex.userId, JSON.stringify({ id: 'otterflo', name: 'Otterflo', model: { provider: 'anthropic', id: 'claude' } }), mode],
    );
    return id;
  };
  /** A connected agent of Alex's, each on a client of its own (one connection per client, person and workspace). */
  const connection = async (workspaceId: string, mode: string) => {
    const id = randomUUID();
    const clientId = `e2e-auto-${id}`;
    await t.db.query(`INSERT INTO oauth_clients (client_id, redirect_uris) VALUES ($1, '["http://127.0.0.1/callback"]')`, [clientId]);
    await t.db.query(
      `INSERT INTO agent_connections (id, workspace_id, user_id, client_id, agent_name, client_kind, mode) VALUES ($1, $2, $3, $4, 'Claude Code', 'registered', $5)`,
      [id, workspaceId, alex.userId, clientId, mode],
    );
    return id;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    dana = await t.signUp('Dana Brooks');
    acme = (await t.createWorkspace(alex.agent, 'Acme')).id;
    capped = (await t.createWorkspace(alex.agent, 'Acme Labs')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [acme, dana.userId]);
    // Acme Labs lets runs go up to Accept edits: its routines and connections stay below Auto.
    await t.db.query(`INSERT INTO agent_settings (workspace_id, max_run_mode) VALUES ($1, 'accept_edits') ON CONFLICT (workspace_id) DO UPDATE SET max_run_mode = 'accept_edits'`, [capped]);

    // Rules the Agent rules page saved at the old default: they move.
    await setRule(acme, 'write_file', 'ask');
    await setRule(acme, 'shell', 'ask');
    await setRule(acme, 'query_source', 'ask');
    await setRule(acme, 'start_helpers', 'ask');
    await setRule(acme, 'update_instructions', 'ask');
    await setRule(acme, 'update_task', 'ask', dana.userId);
    // What an admin chose: Off, an Allowed, and Asks stricter than their tools' defaults. They stay.
    await setRule(acme, 'restore_version', 'off');
    await setRule(acme, 'create_routine', 'off');
    await setRule(acme, 'create_task', 'allowed');
    await setRule(acme, 'post_message', 'ask');
    await setRule(acme, 'git_push', 'ask');
    await setRule(acme, 'edit', 'off', dana.userId);
    await setRule(capped, '*', 'ask');
    // Asks someone chose over an Allowed (security review 2026-12-08): they stay.
    ops = (await t.createWorkspace(alex.agent, 'Acme Ops')).id;
    await setRule(ops, '*', 'allowed');
    await setRule(ops, 'shell', 'ask');
    await setRule(ops, 'open_pull_request', 'ask');
    await setRule(acme, 'create_task', 'ask', dana.userId);

    ids.oldRoutine = await routine(acme, 'Monday report', 'ask_before_changes');
    ids.pickedRoutine = await routine(acme, 'Weekly digest', 'accept_edits');
    ids.cappedRoutine = await routine(capped, 'Lab notes', 'ask_before_changes');
    ids.oldConnection = await connection(acme, 'ask_before_changes');
    ids.fullConnection = await connection(acme, 'full_access');
    ids.cappedConnection = await connection(capped, 'ask_before_changes');
    ids.gmail = randomUUID();
    await t.db.query(
      `INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, handle, name, rules) VALUES ($1, $2, 'gmail', 'cloud', 'workspace', 'team@acme.example', 'Acme Gmail', $3)`,
      [ids.gmail, acme, JSON.stringify({ draft: 'ask', organize: 'off', send: 'ask', delete: 'ask' })],
    );
    ids.slack = randomUUID();
    await t.db.query(
      `INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, handle, name, rules) VALUES ($1, $2, 'slack', 'cloud', 'workspace', 'acme', 'Acme Slack', $3)`,
      [ids.slack, acme, JSON.stringify({ organize: 'ask', post: 'allowed' })],
    );

    // The template database ran the migration already: the log starts empty.
    await t.db.query(`DELETE FROM auto_default_changes`);
    await migrate('up');
  });

  afterAll(async () => {
    await t?.close();
  });

  it('moves rules saved at the old default, the workspace’s and a person’s own', async () => {
    for (const tool of ['write_file', 'shell', 'query_source', 'start_helpers', 'update_instructions']) expect(await rule(acme, tool), tool).toBeUndefined();
    expect(await rule(acme, 'update_task', dana.userId)).toBeUndefined();
  });

  it('keeps an admin’s Off, an Allowed, and an Ask stricter than the default', async () => {
    expect(await rule(acme, 'restore_version')).toBe('off');
    expect(await rule(acme, 'create_routine')).toBe('off');
    expect(await rule(acme, 'create_task')).toBe('allowed');
    // post_message and git_push run by default: an Ask for them is stricter, and stays.
    expect(await rule(acme, 'post_message')).toBe('ask');
    expect(await rule(acme, 'git_push')).toBe('ask');
    expect(await rule(acme, 'edit', dana.userId)).toBe('off');
    // A workspace's "everything else asks" is its own choice.
    expect(await rule(capped, '*')).toBe('ask');
  });

  it('keeps an Ask chosen over an Allowed: the workspace’s under a `*` of Allowed, a person’s over the workspace’s Allowed', async () => {
    expect(await rule(ops, 'shell')).toBe('ask');
    expect(await rule(ops, 'open_pull_request')).toBe('ask');
    expect(await rule(ops, '*')).toBe('allowed');
    expect(await rule(acme, 'create_task', dana.userId)).toBe('ask');
  });

  it('moves routines and connections still in Ask before changes, where the workspace allows Auto', async () => {
    expect(await modeOf('routines', ids.oldRoutine!)).toBe('auto');
    expect(await modeOf('routines', ids.pickedRoutine!)).toBe('accept_edits');
    expect(await modeOf('routines', ids.cappedRoutine!)).toBe('ask_before_changes');
    expect(await modeOf('agent_connections', ids.oldConnection!)).toBe('auto');
    expect(await modeOf('agent_connections', ids.fullConnection!)).toBe('full_access');
    expect(await modeOf('agent_connections', ids.cappedConnection!)).toBe('ask_before_changes');
  });

  it('moves plugin drafts and organizing at the old default, and nothing else', async () => {
    expect(await pluginRules(ids.gmail!)).toEqual({ organize: 'off', send: 'ask', delete: 'ask' });
    expect(await pluginRules(ids.slack!)).toEqual({ post: 'allowed' });
  });

  it('logs each row it moved, and changes nothing when run again', async () => {
    const first = await logged();
    const kinds = first.map((row) => row.kind).sort();
    expect(kinds).toEqual(
      ['agent_connection.mode', 'plugin_rule.draft', 'plugin_rule.organize', 'routine.mode', 'tool_rule', 'tool_rule', 'tool_rule', 'tool_rule', 'tool_rule', 'tool_rule'].sort(),
    );
    expect(first.find((row) => row.kind === 'routine.mode')).toMatchObject({ ref: { id: ids.oldRoutine, workspaceId: acme }, before: 'ask_before_changes', after: 'auto' });
    expect(first.find((row) => row.kind === 'tool_rule' && row.ref.userId === dana.userId)).toMatchObject({ ref: { tool: 'update_task', workspaceId: acme }, before: 'ask' });

    await migrate('up');
    expect(await logged()).toHaveLength(first.length);
    expect(await rule(acme, 'restore_version')).toBe('off');
    expect(await modeOf('routines', ids.cappedRoutine!)).toBe('ask_before_changes');
  });

  it('puts back what it moved when reverted', async () => {
    await migrate('down');
    try {
      expect(await rule(acme, 'write_file')).toBe('ask');
      expect(await rule(acme, 'update_task', dana.userId)).toBe('ask');
      expect(await rule(acme, 'restore_version')).toBe('off');
      expect(await modeOf('routines', ids.oldRoutine!)).toBe('ask_before_changes');
      expect(await modeOf('agent_connections', ids.oldConnection!)).toBe('ask_before_changes');
      expect(await pluginRules(ids.gmail!)).toEqual({ draft: 'ask', organize: 'off', send: 'ask', delete: 'ask' });
      expect(await pluginRules(ids.slack!)).toEqual({ organize: 'ask', post: 'allowed' });
    } finally {
      await migrate('up');
    }
    expect(await rule(acme, 'write_file')).toBeUndefined();
  });
});
