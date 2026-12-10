import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BackgroundCommands, CommandError, MAX_BACKGROUND } from '../background.js';

const until = async (check: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('background commands', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'otterflo-background-'));

  it('runs a command in its working folder, reads what is new each time, and gives its exit code', async () => {
    const commands = new BackgroundCommands(cwd);
    const { commandId } = commands.start('pwd; echo one; sleep 0.2; echo two; exit 3');
    expect(commandId).toBe('cmd_1');
    expect(commands.commandOf(commandId)).toBe('pwd; echo one; sleep 0.2; echo two; exit 3');
    await until(() => !commands.output(commandId).running);
    const all = commands.output(commandId);
    expect(all.output).toContain('one\ntwo\n');
    expect(all.output.split('\n')[0]).toMatch(/otterflo-background-/);
    expect(all).toMatchObject({ running: false, exitCode: 3, skipped: 0 });
    // Since the last read: nothing new.
    expect(commands.output(commandId, all.next)).toMatchObject({ output: '', next: all.next });
    expect(commands.output(commandId, all.next - 4).output).toBe('two\n');
  });

  it('stops a command and what it started, and keeps at most five running', async () => {
    const commands = new BackgroundCommands(cwd);
    const ids = Array.from({ length: MAX_BACKGROUND }, () => commands.start('sleep 30 & wait').commandId);
    expect(() => commands.start('sleep 30')).toThrow(CommandError);
    expect(() => commands.start('sleep 30')).toThrow('At most 5 commands run in the background at once.');
    const stopped = await commands.stop(ids[0]);
    expect(stopped).toMatchObject({ commandId: 'cmd_1', running: false });
    expect(commands.running()).toBe(MAX_BACKGROUND - 1);
    commands.stopAll();
    await until(() => commands.running() === 0);
    expect(() => commands.output('cmd_99')).toThrow('There is no background command cmd_99.');
  });
});
