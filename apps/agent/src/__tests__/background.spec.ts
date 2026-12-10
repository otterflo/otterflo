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

  it('runs, counts and stops what a shell that ended at once started, as `npm run dev &` does', async () => {
    const commands = new BackgroundCommands(cwd);
    const { commandId } = commands.start('sleep 30 & echo "$!"');
    await until(() => /\d+\n/.test(commands.output(commandId).output));
    const grandchild = Number(commands.output(commandId).output.trim());
    // The shell is gone at once; what it started runs on, and so does the command.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(running(grandchild)).toBe(true);
    expect(commands.output(commandId)).toMatchObject({ running: true, exitCode: null });
    expect(commands.running()).toBe(1);
    // It counts toward the five.
    const others = Array.from({ length: MAX_BACKGROUND - 1 }, () => commands.start('sleep 30 &').commandId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(commands.running()).toBe(MAX_BACKGROUND);
    expect(() => commands.start('sleep 30')).toThrow('At most 5 commands run in the background at once.');
    // stop_command stops what it started, though its shell ended long ago.
    expect(await commands.stop(commandId)).toEqual({ commandId, running: false, exitCode: 0 });
    await until(() => !running(grandchild));
    expect(commands.output(commandId)).toMatchObject({ running: false, exitCode: 0 });
    // stopAll sweeps every group ever started, ended shells included.
    expect(others.every((id) => commands.output(id).running)).toBe(true);
    commands.stopAll();
    await until(() => commands.running() === 0);
    for (const id of others) expect(commands.output(id).running).toBe(false);
    // A stopped command's group is never signaled again, and stopping it again says it ended.
    expect(await commands.stop(commandId)).toEqual({ commandId, running: false, exitCode: 0 });
  });

  it('keeps a character whole when its bytes come in two chunks', async () => {
    const commands = new BackgroundCommands(cwd);
    // The euro sign's three bytes, split across two writes with a pause between.
    const { commandId } = commands.start("printf '\\342\\202'; sleep 0.3; printf '\\254 and caf\\303'; sleep 0.3; printf '\\251\\n'");
    await until(() => !commands.output(commandId).running);
    expect(commands.output(commandId).output).toBe('€ and café\n');
  });
});

/** Whether a process is there. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
