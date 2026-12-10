// Background commands in the sandbox (contracts/builtin-agent.md, "Background commands"): `bash`
// with `background: true` starts one and answers at once with its id; `command_output` reads what
// it wrote since last time and whether it still runs; `stop_command` stops it. Each runs in a
// process group of its own, so stopping it stops what it started too. They end with the agent's
// prompt when it is canceled, and with the agent's process. At most five run at once.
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
  exitCode: number | null;
  running: boolean;
  ended: Promise<void>;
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

  running(): number {
    return [...this.#commands.values()].filter((command) => command.running).length;
  }

  start(command: string): { commandId: string } {
    if (!command.trim()) throw new CommandError('The command is empty.');
    if (this.running() >= MAX_BACKGROUND) {
      throw new CommandError(`At most ${MAX_BACKGROUND} commands run in the background at once. Stop one with stop_command first.`);
    }
    const id = `cmd_${++this.#next}`;
    const child = spawn('bash', ['-c', command], { cwd: this.cwd, env: this.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let ended: () => void = () => {};
    const entry: Running = { id, command, child, text: '', base: 0, exitCode: null, running: true, ended: new Promise((resolve) => (ended = resolve)) };
    const append = (chunk: Buffer) => {
      entry.text += chunk.toString('utf8');
      if (entry.text.length > KEPT_CHARS) {
        const drop = entry.text.length - KEPT_CHARS;
        entry.text = entry.text.slice(drop);
        entry.base += drop;
      }
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (!entry.running) return;
      entry.running = false;
      entry.exitCode = code ?? (signal ? 128 + (signalNumbers[signal] ?? 15) : null);
      ended();
    };
    child.on('error', (error) => {
      append(Buffer.from(`${error.message}\n`));
      finish(127, null);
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
    return { commandId: entry.id, output, next: end, skipped, running: entry.running, exitCode: entry.exitCode };
  }

  /** Stops a command and what it started: TERM, then KILL after a grace time. */
  async stop(id: unknown): Promise<{ commandId: string; running: boolean; exitCode: number | null }> {
    const entry = this.#entry(id);
    if (entry.running) {
      kill(entry, 'SIGTERM');
      const timer = setTimeout(() => kill(entry, 'SIGKILL'), STOP_GRACE_MS);
      await entry.ended;
      clearTimeout(timer);
    }
    return { commandId: entry.id, running: entry.running, exitCode: entry.exitCode };
  }

  /** Stops every command at once, without waiting: on a cancel and when the agent ends. */
  stopAll(): void {
    for (const entry of this.#commands.values()) {
      if (!entry.running) continue;
      kill(entry, 'SIGKILL');
    }
  }
}

const signalNumbers: Partial<Record<NodeJS.Signals, number>> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };

function kill(entry: Running, signal: NodeJS.Signals) {
  const pid = entry.child.pid;
  if (!pid) return;
  try {
    // The whole process group: the command and what it started.
    process.kill(-pid, signal);
  } catch {
    try {
      entry.child.kill(signal);
    } catch {
      // Gone already.
    }
  }
}
