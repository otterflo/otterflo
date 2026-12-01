import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Env } from '../../../config/lib/env.js';
import type { MyFilesService } from '../../../my-files/services/my-files.service.js';
import type { TeamsService } from '../../../teams/services/teams.service.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { AccessTokensService } from '../access-tokens.service.js';
import { StorageAccessService, storageTokenLabels } from '../storage-access.service.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const runId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const opencode = { id: 'opencode', name: 'OpenCode' };

/** The service over fakes; `minted` holds what each token was minted with. */
function setup(options: { chatRoot?: string | null; role?: string; myFilesRoot?: string | null; runMyFilesRoot?: string | null } = {}) {
  const minted: Array<Parameters<AccessTokensService['mint']>[0]> = [];
  const service = new StorageAccessService(
    { membership: async () => ({ role: options.role ?? 'owner' }) } as unknown as WorkspaceAccessService,
    { memberRootIds: async () => [] } as unknown as TeamsService,
    {
      mint: async (input: Parameters<AccessTokensService['mint']>[0]) => {
        minted.push(input);
        return { token: 'token', expiresAt: new Date() };
      },
    } as unknown as AccessTokensService,
    { rootOf: async () => options.myFilesRoot ?? null } as unknown as MyFilesService,
    { STORAGE_PUBLIC_URL: 'http://storage.test' } as Env,
    {
      // The run's private roots: its chat's files, and its person's My files when the run may reach them.
      query: async () => [{ files_root_id: options.chatRoot ?? null, my_files_root: options.runMyFilesRoot ?? null }],
    } as unknown as DataSource,
  );
  return { service, minted };
}

const person: Actor = { userId: 'u-1', name: 'Alex Morgan', email: 'alex@example.com', image: null, apiKey: null, activeWorkspaceId: workspaceId };

describe('storage tokens for runs', () => {
  it("names the run the API mints a run's token for", async () => {
    const { service, minted } = setup();
    await service.issue(person, workspaceId, opencode, { onlyRoots: ['root-1'], runId });
    expect(minted[0]).toMatchObject({ agent: opencode, runId });
  });

  it("names a run token's run for every token its MCP calls get", async () => {
    const { service, minted } = setup();
    const actor: Actor = {
      ...person,
      apiKey: { id: `run:${runId}`, name: 'OpenCode', workspaceId },
      run: { id: runId, agent: opencode, expiresAt: new Date() },
    };
    await service.issue(actor, workspaceId);
    await service.issue(actor, workspaceId, opencode, { onlyRoots: ['root-1'] });
    expect(minted.map((input) => [input.agent, input.runId])).toEqual([
      [opencode, runId],
      [opencode, runId],
    ]);
  });

  it('names no run for a person, an API key or an agent outside a run', async () => {
    const { service, minted } = setup();
    await service.issue(person, workspaceId);
    await service.issue({ ...person, apiKey: { id: 'key-1', name: 'Scripts', workspaceId } }, workspaceId);
    await service.issue(person, workspaceId, { id: 'claude-code', name: 'Claude Code' });
    expect(minted.map((input) => input.runId)).toEqual([null, null, null]);
  });
});

describe('agent and device labels (contracts/desktop.md)', () => {
  const desktop: Actor = { ...person, desktop: { device: "Alex's Mac" } };
  const claude = { id: 'claude-code', name: 'Claude Code' };

  it('lets a desktop sign-in session label its token with Claude Code and the device', async () => {
    expect(storageTokenLabels(desktop, { agent: 'claude-code', device: "  Alex's Mac " })).toEqual({ agent: claude, device: "Alex's Mac" });
    expect(storageTokenLabels(desktop, { device: "Alex's Mac" })).toEqual({ device: "Alex's Mac" });
    expect(storageTokenLabels(desktop, { agent: 'claude-code' })).toEqual({ agent: claude });
    expect(storageTokenLabels(desktop, {})).toEqual({});

    const { service, minted } = setup();
    const { agent, device } = storageTokenLabels(desktop, { agent: 'claude-code', device: "Alex's Mac" });
    await service.issue(desktop, workspaceId, agent, { device });
    expect(minted[0]).toMatchObject({ agent: claude, device: "Alex's Mac", runId: null });
  });

  it('asks nothing of anyone who sends no labels', () => {
    for (const actor of [person, desktop, { ...person, apiKey: { id: 'key-1', name: 'Scripts', workspaceId } }]) {
      expect(storageTokenLabels(actor, undefined)).toEqual({});
      expect(storageTokenLabels(actor, {})).toEqual({});
    }
  });

  it('refuses labels from browser sessions, API keys and runs', () => {
    const run: Actor = {
      ...desktop,
      apiKey: { id: `run:${runId}`, name: 'OpenCode', workspaceId },
      run: { id: runId, agent: opencode, expiresAt: new Date() },
    };
    const key: Actor = { ...desktop, apiKey: { id: 'key-1', name: 'Scripts', workspaceId } };
    for (const actor of [person, { ...person, desktop: null }, key, run]) {
      for (const labels of [{ agent: 'claude-code' }, { device: "Alex's Mac" }]) {
        expect(() => storageTokenLabels(actor, labels)).toThrow(/only for the Otterflo app/);
      }
    }
  });

  it('takes only the agents a Mac runs (Claude Code, Codex and Antigravity), and device names that fit', () => {
    expect(storageTokenLabels(desktop, { agent: 'codex', device: "Alex's Mac" })).toEqual({ agent: { id: 'codex', name: 'Codex' }, device: "Alex's Mac" });
    expect(storageTokenLabels(desktop, { agent: 'antigravity' })).toEqual({ agent: { id: 'antigravity', name: 'Antigravity' } });
    for (const agent of ['opencode', 'otterflo', 'api-key', '', 'Claude Code', 'Codex', 'Antigravity', 'constructor', '__proto__', 'toString']) {
      expect(() => storageTokenLabels(desktop, { agent })).toThrow('agent must be one of: claude-code, codex, antigravity.');
    }
    for (const device of ['', '   ', 'M'.repeat(65), 'Alex\nMac']) {
      expect(() => storageTokenLabels(desktop, { device })).toThrow(/device must be 1 to 64 characters/);
    }
  });
});

describe("a chat's own files (contracts/access-token.md, \"Private roots\")", () => {
  const chatRoot = '5c0a7e1b-2d3f-8a4b-9c5d-6e7f8091a2b3';

  it("names the run's chat's files root, read-only, beside what narrowing kept", async () => {
    const { service, minted } = setup({ chatRoot });
    await service.issue(person, workspaceId, opencode, { onlyRoots: ['root-1'], runId });
    expect(minted[0]?.roots).toEqual({ 'root-1': ['list', 'read', 'write'], [chatRoot]: ['list', 'read'] });
  });

  it('adds nothing for a run whose chat has no files, or a token for no run', async () => {
    const none = setup();
    await none.service.issue(person, workspaceId, opencode, { runId });
    expect(Object.keys(none.minted[0]!.roots)).toEqual(['*']);
    const people = setup({ chatRoot });
    await people.service.issue(person, workspaceId);
    expect(people.minted[0]?.roots).toEqual({ '*': ['list', 'read', 'write'] });
  });

  it("gives an owner's chat files token only the root it names, never \"*\"", async () => {
    const { service, minted } = setup({ role: 'owner' });
    await service.issueRoots(person, workspaceId, { [chatRoot]: ['list', 'read'] });
    expect(minted[0]?.roots).toEqual({ [chatRoot]: ['list', 'read'] });
  });
});

describe('My files (contracts/access-token.md, "Private roots")', () => {
  const mine = '6d1b8f2c-3e4a-8b5c-9d6e-7f8091a2b3c4';

  it("names the person's own My files for their session, with write, beside \"*\"", async () => {
    const { service, minted } = setup({ myFilesRoot: mine });
    await service.issue(person, workspaceId, undefined, { myFiles: 'write' });
    expect(minted[0]?.roots).toEqual({ '*': ['list', 'read', 'write'], [mine]: ['list', 'read', 'write'] });
  });

  it('reads it only, to look up what they attach', async () => {
    const { service, minted } = setup({ myFilesRoot: mine, role: 'member' });
    await service.issue(person, workspaceId, undefined, { myFiles: 'read' });
    expect(minted[0]?.roots).toEqual({ [mine]: ['list', 'read'] });
  });

  it('leaves it out of every other token', async () => {
    const { service, minted } = setup({ myFilesRoot: mine });
    await service.issue(person, workspaceId);
    await service.issue({ ...person, apiKey: { id: 'key-1', name: 'Scripts', workspaceId } }, workspaceId);
    expect(minted.map((input) => Object.keys(input.roots))).toEqual([['*'], ['*']]);
  });

  it('names it read-only for a run its person chose it for, and never for one they did not', async () => {
    const chose = setup({ myFilesRoot: mine, runMyFilesRoot: mine });
    // Even asked for write, a run's token reads only.
    await chose.service.issue(person, workspaceId, opencode, { runId, myFiles: 'write' });
    expect(chose.minted[0]?.roots[mine]).toEqual(['list', 'read']);
    const didNot = setup({ myFilesRoot: mine, runMyFilesRoot: null });
    await didNot.service.issue(person, workspaceId, opencode, { runId, myFiles: 'write' });
    expect(didNot.minted[0]?.roots[mine]).toBeUndefined();
  });
});
