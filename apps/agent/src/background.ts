// Background commands in the sandbox (contracts/builtin-agent.md, "Background commands"): `bash`
// with `background: true` starts one and answers at once with its id; `command_output` reads what
// it wrote since last time and whether it still runs; `stop_command` stops it. Each runs in a
// process group of its own, and is the group: it runs while anything in it does, so a shell that
// ends at once (`npm run dev &`) leaves a command that runs until what it started ends. Stopping
// it signals the whole group. Every group ever started ends with the agent's prompt when it is
// canceled, and with the agent's process. At most five run at once.
//
// A group whose processes all ended is gone for good: it is never signaled again, since its
// number may be another's by then. The sandbox's init (tini, on Docker) reaps what a shell left.
import { type ChildProcess, spawn } from 'node:child_process';

/** The most commands that run at once. */
export const MAX_BACKGROUND = 5;
/** What a command's output keeps: its last 1 MiB. */
const KEPT_CHARS = 1024 * 1024;
/** The most one `command_output` returns: the newest 50 KB of what is new. */
const READ_CHARS = 50 * 1024;
/** How long a stopped command has to end before it is killed. */
const STOP_GRACE_MS = 2_000;

export interface CommandOutput {
  commandId: string;
  /** What it wrote (stdout and stderr together) since `since`. */
  output: string;
  /** Pass as `since` next time. */
  next: number;
  /** Output from before `since` that was dropped, or cut from this answer. */
  skipped: number;
  running: boolean;
  exitCode: number | null;
}

interface Running {
  id: string;
  command: string;
  child: ChildProcess;
  /** The kept output; `base` is the offset of its first character in all the command wrote. */
  text: string;
  base: number;
  /** The shell's exit code, once it ended. */
  exitCode: number | null;
  /** The shell, the group's leader, still runs. */
  leader: boolean;
  /** Nothing in the group runs any more: it is never signaled again. */
  gone: boolean;
}

/** A plain error the tool returns to the model. */
export class CommandError extends Error {}

export class BackgroundCommands {
  readonly #commands = new Map<string, Running>();
  #next = 0;

  constructor(
    private readonly cwd: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  /** The command a command id stands for, for step titles. */
  commandOf(id: unknown): string | null {
    return typeof id === 'string' ? (this.#commands.get(id)?.command ?? null) : null;
  }

  /** Commands that run: each one's shell, or anything it started. */
  running(): number {
    return [...this.#commands.values()].filter((entry) => alive(entry)).length;
  }

  start(command: string): { commandId: string } {
    if (!command.trim()) throw new CommandError('The command is empty.');
    if (this.running() >= MAX_BACKGROUND) {
      throw new CommandError(`At most ${MAX_BACKGROUND} commands run in the background at once. Stop one with stop_command first.`);
    }
    const id = `cmd_${++this.#next}`;
    // A group of its own (detached), led by the shell: the group's number is the shell's pid.
    const child = spawn('bash', ['-c', command], { cwd: this.cwd, env: this.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const entry: Running = { id, command, child, text: '', base: 0, exitCode: null, leader: true, gone: false };
    const append = (chunk: string) => {
      entry.text += chunk;
      if (entry.text.length > KEPT_CHARS) {
        const drop = entry.text.length - KEPT_CHARS;
        entry.text = entry.text.slice(drop);
        entry.base += drop;
      }
    };
    // Each stream decodes its own bytes, so a character split across two chunks comes out whole.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const finish = (code: number | null, by: NodeJS.Signals | null) => {
      if (!entry.leader) return;
      entry.leader = false;
      entry.exitCode = code ?? (by ? 128 + (signalNumbers[by] ?? 15) : null);
    };
    child.on('error', (error) => {
      append(`${error.message}\n`);
      finish(127, null);
      // It never started: there is no group.
      if (!child.pid) entry.gone = true;
    });
    child.on('exit', finish);
    this.#commands.set(id, entry);
    return { commandId: id };
  }

  #entry(id: unknown): Running {
    const entry = typeof id === 'string' ? this.#commands.get(id) : undefined;
    if (!entry) throw new CommandError(`There is no background command ${String(id)}. bash with background: true gives each its commandId.`);
    return entry;
  }

  output(id: unknown, since?: unknown): CommandOutput {
    const entry = this.#entry(id);
    const end = entry.base + entry.text.length;
    const from = typeof since === 'number' && Number.isFinite(since) ? Math.max(0, Math.min(Math.floor(since), end)) : 0;
    const kept = Math.max(from, entry.base);
    let output = entry.text.slice(kept - entry.base);
    let skipped = kept - from;
    if (output.length > READ_CHARS) {
      skipped += output.length - READ_CHARS;
      output = output.slice(-READ_CHARS);
    }
    const running = alive(entry);
    // The shell's exit code once nothing runs: while what it started runs, the command does.
    return { commandId: entry.id, output, next: end, skipped, running, exitCode: running ? null : entry.exitCode };
  }

  /** Stops a command and everything it started, its shell ended or not: TERM, then KILL after a grace time. */
  async stop(id: unknown): Promise<{ commandId: string; running: boolean; exitCode: number | null }> {
    const entry = this.#entry(id);
    if (alive(entry)) {
      signal(entry, 'SIGTERM');
      if (!(await ended(entry, STOP_GRACE_MS))) {
        signal(entry, 'SIGKILL');
        await ended(entry, STOP_GRACE_MS);
      }
    }
    const running = alive(entry);
    return { commandId: entry.id, running, exitCode: running ? null : entry.exitCode };
  }

  /**
   * Stops every command at once, without waiting: on a cancel and when the agent ends. Every group
   * ever started that isn't gone, shells that ended long ago included.
   */
  stopAll(): void {
    for (const entry of this.#commands.values()) signal(entry, 'SIGKILL');
  }
}

const signalNumbers: Partial<Record<NodeJS.Signals, number>> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };

/** Whether anything in a command's group runs: its shell, or what it started. */
function alive(entry: Running): boolean {
  if (entry.gone) return false;
  if (entry.leader) return true;
  return signal(entry, 0);
}

/**
 * Sends a signal to a command's whole process group (0: only checks it is there). False when the
 * group is gone, which it then stays: its number is never signaled again.
 */
function signal(entry: Running, sent: NodeJS.Signals | 0): boolean {
  const pid = entry.child.pid;
  if (entry.gone || !pid) return false;
  try {
    process.kill(-pid, sent);
    return true;
  } catch (error) {
    // EPERM: there, but not ours to signal. ESRCH: nothing in it runs.
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    if (!entry.leader) entry.gone = true;
    return false;
  }
}

/** Waits up to `ms` for nothing in a command's group to run. True when it ended. */
async function ended(entry: Running, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (alive(entry)) {
    if (Date.now() >= end) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}
