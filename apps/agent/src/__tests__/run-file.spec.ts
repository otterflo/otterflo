import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_STEPS, parseRunFile, RunFileError } from '../run-file.js';

const base = {
  version: 1,
  run: { id: 'run-1', kind: 'task', taskId: 'MKT-12', agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' } },
  history: [{ role: 'user', content: 'Hi', name: 'Alex Morgan' }, { role: 'system', content: 'not ours' }, 'nonsense'],
  person: { userId: 'u1', name: 'Alex Morgan' },
  workspace: { id: 'w1', name: 'Acme' },
  model: { provider: 'mistral', id: 'mistral-large', api: 'openai', baseUrl: 'http://models.otterflo.internal:4310/v1', apiKey: 'ofp_x', fastId: null },
  mcpToolTimeoutMs: 360_000,
};

describe('the run file', () => {
  it('keeps what the agent uses, with defaults for what it may leave out', () => {
    expect(parseRunFile(base)).toEqual({
      version: 1,
      // A run file that doesn't say posts is a run without them.
      run: { id: 'run-1', kind: 'task', taskId: 'MKT-12', agent: { name: 'Otterflo' }, posts: false },
      // Only user and assistant messages.
      history: [{ role: 'user', content: 'Hi', name: 'Alex Morgan' }],
      person: { name: 'Alex Morgan' },
      workspace: { name: 'Acme' },
      // A model the file doesn't say sees images doesn't.
      model: { provider: 'mistral', id: 'mistral-large', api: 'openai', baseUrl: 'http://models.otterflo.internal:4310/v1', apiKey: 'ofp_x', images: false },
      mcpToolTimeoutMs: 360_000,
      maxSteps: DEFAULT_MAX_STEPS,
      // No guide (a runner from before it, or a workspace whose people wrote none): none in the prompt.
      guide: null,
      // No workspace map in the run file: none in the prompt.
      workspaceMap: null,
      // Neither a lead nor a helper.
      swarm: null,
      // A run file from before effort, Auto and the sandbox: the old agent, MCP tools only.
      effort: null,
      routing: null,
      sandbox: null,
    });
    expect(parseRunFile({ ...base, maxSteps: 7 }).maxSteps).toBe(7);
    expect(parseRunFile({ ...base, model: { ...base.model, images: true } }).model.images).toBe(true);
    expect(parseRunFile({ ...base, model: { ...base.model, images: 'yes' } }).model.images).toBe(false);
    expect(parseRunFile({ ...base, workspaceMap: '# Workspace map\n' }).workspaceMap).toBe('# Workspace map\n');
    expect(parseRunFile({ ...base, workspaceMap: 42 }).workspaceMap).toBeNull();
    expect(parseRunFile({ ...base, guide: '## Instructions for every agent\n\nCite sources.\n' }).guide).toBe('## Instructions for every agent\n\nCite sources.\n');
    expect(parseRunFile({ ...base, guide: '  ' }).guide).toBeNull();
    expect(parseRunFile({ ...base, guide: { workspace: 'Cite sources.' } }).guide).toBeNull();
    expect(parseRunFile({ ...base, mcpToolTimeoutMs: undefined }).mcpToolTimeoutMs).toBe(360_000);
  });

  it('reads effort, routing and the sandbox, leaving out what it cannot use', () => {
    expect(parseRunFile({ ...base, effort: 'xhigh' }).effort).toBe('xhigh');
    expect(parseRunFile({ ...base, effort: 'ultra' }).effort).toBe('ultra');
    expect(parseRunFile({ ...base, effort: 'turbo' }).effort).toBeNull();
    expect(parseRunFile({ ...base, routing: { classes: ['quick'], table: {} } }).routing).toEqual({ classes: ['quick'], table: {} });
    expect(parseRunFile({ ...base, routing: null }).routing).toBeNull();
    // A runner that says nothing of the working folder: no workspace files there, nothing saved.
    expect(parseRunFile({ ...base, sandbox: { workspace: '/workspace/', scratch: '/home/agent/scratch' } }).sandbox).toEqual({
      workspace: '/workspace',
      scratch: '/home/agent/scratch',
      view: 'none',
      saved: 'none',
      folder: null,
      repos: [],
    });
    // What the working folder holds and whether it is saved, with the run's folder as its workspace path.
    const task = parseRunFile({ ...base, folder: 'Marketing/Spring launch/', sandbox: { workspace: '/workspace/Marketing/Spring launch', scratch: '/home/agent/scratch', view: 'full', saved: 'folder' } });
    expect(task.sandbox).toMatchObject({ view: 'full', saved: 'folder', folder: '/Marketing/Spring launch' });
    expect(parseRunFile({ ...base, sandbox: { workspace: '/workspace', scratch: '/s', view: 'full', saved: 'none' } }).sandbox).toMatchObject({ view: 'full', saved: 'none', folder: null });
    expect(parseRunFile({ ...base, folder: '/Sales', sandbox: { workspace: '/workspace', scratch: '/s', view: 'folder', saved: 'folder' } }).sandbox).toMatchObject({ view: 'folder', saved: 'folder', folder: '/Sales' });
    // Nothing it can't read counts as saved: an unknown view holds no workspace files.
    expect(parseRunFile({ ...base, folder: '/Sales/../Finance', sandbox: { workspace: '/workspace', scratch: '/s', view: 'cloud', saved: 'folder' } }).sandbox).toMatchObject({ view: 'none', saved: 'none', folder: null });
    expect(parseRunFile({ ...base, sandbox: { workspace: '/workspace', scratch: '/s', view: 'folder', saved: true } }).sandbox).toMatchObject({ view: 'folder', saved: 'none' });
    for (const sandbox of [{ workspace: '/workspace' }, { workspace: 'workspace', scratch: '/tmp' }, { workspace: '/workspace/../etc', scratch: '/tmp' }, 'yes']) {
      expect(parseRunFile({ ...base, sandbox }).sandbox).toBeNull();
    }
  });

  it("reads the sandbox's repo checkouts, with defaults for what it can't read, and leaves out an entry it can't use", () => {
    const sandbox = { workspace: '/workspace', scratch: '/home/agent/scratch', view: 'full', saved: 'none' };
    const app = { path: '/workspace/Engineering/app/', repo: 'acme/app', branch: 'otterflo/chat-1a2b3c4d-fix-login', base: 'develop', branchMade: false, sparse: true, pushRule: 'ask' };
    const repos = parseRunFile({
      ...base,
      sandbox: {
        ...sandbox,
        repos: [
          app,
          // Defaults: on its branch, whole, base main, pushes allowed.
          { path: '/workspace/Engineering/site', repo: 'acme/site', branch: 'otterflo/chat-1a2b3c4d-fix-login', pushRule: 'sometimes' },
          // Left out: no usable path, repo or branch.
          { ...app, path: 'Engineering/app' },
          { ...app, path: '/workspace/../etc' },
          { ...app, repo: '' },
          { ...app, branch: 'two words' },
          'acme/app',
        ],
      },
    }).sandbox!.repos;
    expect(repos).toEqual([
      { path: '/workspace/Engineering/app', repo: 'acme/app', branch: 'otterflo/chat-1a2b3c4d-fix-login', base: 'develop', branchMade: false, sparse: true, pushRule: 'ask' },
      { path: '/workspace/Engineering/site', repo: 'acme/site', branch: 'otterflo/chat-1a2b3c4d-fix-login', base: 'main', branchMade: true, sparse: false, pushRule: 'allowed' },
    ]);
    // A runner from before them, or a list that isn't one: no repos.
    expect(parseRunFile({ ...base, sandbox }).sandbox!.repos).toEqual([]);
    expect(parseRunFile({ ...base, sandbox: { ...sandbox, repos: { path: '/workspace' } } }).sandbox!.repos).toEqual([]);
  });

  it("reads a lead's and a helper's part (contracts/agent-swarms.md, \"Runner protocol\")", () => {
    expect(parseRunFile({ ...base, swarm: { role: 'lead', depth: 0, canStartHelpers: true, wake: { reason: 'helpers', text: 'News.', turn: 2 } } }).swarm).toEqual({
      role: 'lead',
      depth: 0,
      canStartHelpers: true,
      helper: null,
    });
    expect(
      parseRunFile({
        ...base,
        swarm: {
          role: 'helper',
          depth: 1,
          canStartHelpers: false,
          helper: { leadAgent: 'Claude Code', scope: { write: ['/Marketing/copy', 'relative', 7], shared: ['/Marketing/plan.md'] }, combine: 'lead_branch' },
        },
      }).swarm,
    ).toEqual({ role: 'helper', depth: 1, canStartHelpers: false, helper: { leadAgent: 'Claude Code', scope: { write: ['/Marketing/copy'], shared: ['/Marketing/plan.md'] } } });
    expect(parseRunFile({ ...base, swarm: null }).swarm).toBeNull();
    expect(parseRunFile({ ...base, swarm: { role: 'boss' } }).swarm).toBeNull();
  });

  it('says plainly what is missing or wrong, and never repeats the token', () => {
    const fails = (value: unknown) => {
      try {
        parseRunFile(value);
      } catch (error) {
        expect(error).toBeInstanceOf(RunFileError);
        return (error as Error).message;
      }
      throw new Error('It was read.');
    };
    expect(fails([])).toBe('it is not a JSON object.');
    expect(fails({ ...base, version: 2 })).toBe('it has version 2; this agent reads version 1.');
    expect(fails({ ...base, run: { ...base.run, kind: 'other' } })).toBe('it has no run kind.');
    expect(fails({ ...base, model: { ...base.model, api: 'responses' } })).toBe('its model api is "responses"; it must be "anthropic" or "openai".');
    expect(fails({ ...base, model: { ...base.model, baseUrl: '' } })).toBe('it has no model baseUrl.');
    expect(fails({ ...base, model: { ...base.model, apiKey: null } })).toBe('it has no model apiKey.');
  });
});
