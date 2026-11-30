import { describe, expect, it } from 'vitest';
import { parseCommand, runCommand, UsageError } from '../suspension-command.js';
import { suspendedMessage, suspensionLogLine, type SuspensionView } from '../suspensions.js';

describe("the host's command", () => {
  it('reads suspend, resume and suspensions', () => {
    expect(parseCommand(['workspaces', 'suspend', 'acme', '--reason', ' Mining ', '--by', 'dana@acme.example'])).toEqual({
      kind: 'suspend',
      workspace: 'acme',
      reason: 'Mining',
      by: 'dana@acme.example',
    });
    expect(parseCommand(['workspaces', 'suspend', 'acme', '--reason=Spam = lots'])).toEqual({ kind: 'suspend', workspace: 'acme', reason: 'Spam = lots', by: null });
    expect(parseCommand(['workspaces', 'resume', 'acme'])).toEqual({ kind: 'resume', workspace: 'acme', by: null });
    expect(parseCommand(['workspaces', 'suspensions', '--all'])).toEqual({ kind: 'list', all: true });
    expect(parseCommand([])).toEqual({ kind: 'help' });
    expect(parseCommand(['workspaces', 'suspend', '--help'])).toEqual({ kind: 'help' });
  });

  it('says what is wrong with a command', () => {
    const wrong: Array<[string[], RegExp]> = [
      [['workspaces', 'suspend', 'acme'], /needs --reason/],
      [['workspaces', 'suspend', 'acme', '--reason'], /--reason needs a value/],
      [['workspaces', 'suspend', 'acme', '--reason', 'x'.repeat(501)], /at most 500/],
      [['workspaces', 'suspend', '--reason', 'x'], /takes one workspace/],
      [['workspaces', 'resume', 'acme', 'other'], /takes one workspace/],
      [['workspaces', 'delete', 'acme'], /Unknown action delete/],
      [['users', 'suspend'], /Unknown command users/],
      [['workspaces', 'suspensions', 'acme'], /takes no workspace/],
      [['workspaces', 'resume', 'acme', '--force'], /Unknown option --force/],
    ];
    for (const [argv, message] of wrong) expect(() => parseCommand(argv), argv.join(' ')).toThrow(UsageError);
    for (const [argv, message] of wrong) expect(() => parseCommand(argv)).toThrow(message);
  });

  it('refuses a workspace or a person that is not there, writing nothing', async () => {
    const asked: string[] = [];
    const query = async (sql: string) => (asked.push(sql), []);
    expect(await runCommand({ kind: 'suspend', workspace: 'nobody', reason: 'x', by: null }, query)).toEqual({ lines: [], error: 'No workspace has the id or slug nobody.', code: 1 });
    expect(asked.some((sql) => sql.includes('INSERT'))).toBe(false);
  });
});

describe('suspension words', () => {
  it('say what a refused start means, and log one JSON line', () => {
    expect(suspendedMessage('Acme')).toBe("Acme is suspended, so its agents can't start runs. Its files are as they were.");
    const view: SuspensionView = {
      id: 's1',
      workspace: { id: 'w1', name: 'Acme', slug: 'acme' },
      reason: 'Mining',
      suspendedAt: new Date('2026-11-30T10:00:00Z'),
      suspendedBy: { userId: null, name: "the server's operator" },
      source: 'host',
      liftedAt: new Date('2026-11-30T11:00:00Z'),
      liftedBy: { userId: 'u1', name: 'Dana Brooks' },
      liftSource: 'web',
    };
    expect(JSON.parse(suspensionLogLine('workspace.suspended', view))).toEqual({
      event: 'workspace.suspended',
      workspaceId: 'w1',
      slug: 'acme',
      by: { userId: null, name: "the server's operator" },
      source: 'host',
      reason: 'Mining',
      at: '2026-11-30T10:00:00.000Z',
    });
    expect(JSON.parse(suspensionLogLine('workspace.resumed', view))).toMatchObject({ event: 'workspace.resumed', by: { userId: 'u1' }, source: 'web', at: '2026-11-30T11:00:00.000Z' });
  });
});
