// An in-memory Sandbox for tests. It understands the few commands this package runs
// (mkdir, find -printf, xargs sha256sum) and hands anything else to `onExec`.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { SandboxError } from '../errors.js';
import type {
  ExecOptions,
  ExecResult,
  Sandbox,
  SandboxCreateOptions,
  SandboxFile,
  SandboxProcess,
  SandboxProvider,
} from '../types.js';

export interface ExecCall {
  command: string[];
  options: ExecOptions;
}

export class FakeSandbox implements Sandbox {
  readonly id: string;
  readonly workdir: string;
  readonly files = new Map<string, Uint8Array>();
  readonly readOnly = new Set<string>();
  readonly folders = new Set<string>(['/']);
  readonly execs: ExecCall[] = [];
  readonly endpoints = new Map<number, string>();
  readonly spawns: ExecCall[] = [];
  /** `readFile` throws these, by absolute path: a file the agent made unreadable, say. */
  readonly readFailures = new Map<string, Error>();
  stopped = false;
  /** Until when `keep` kept it. */
  keptUntil: Date | null = null;
  onExec: (command: string[], options: ExecOptions) => ExecResult | Promise<ExecResult> | undefined = () => undefined;
  onSpawn: (command: string[], options: ExecOptions) => SandboxProcess = () => {
    throw new SandboxError('invalid', 'This fake sandbox has no process to start.');
  };

  constructor(options: { id?: string; workdir?: string } = {}) {
    this.id = options.id ?? 'fake-sandbox';
    this.workdir = options.workdir ?? '/workspace';
    this.#mkdir(this.workdir);
  }

  async exec(command: string[], options: ExecOptions = {}): Promise<ExecResult> {
    if (this.stopped) throw new SandboxError('invalid', 'The sandbox has stopped.');
    this.execs.push({ command, options });
    const handled = await this.onExec(command, options);
    if (handled) return handled;
    const cwd = options.cwd ?? this.workdir;
    const [program, ...args] = command;
    if (program === 'mkdir') {
      for (const arg of args) if (!arg.startsWith('-')) this.#mkdir(posix.resolve(cwd, arg));
      return ok();
    }
    if (program === 'find' && args.includes('-printf')) return ok(this.#find(cwd, args));
    if (program === 'xargs' && args.includes('sha256sum')) {
      // Like sha256sum: files it can't read are left out, said on stderr, and xargs exits 123.
      const paths = String(options.stdin ?? '').split('\0').filter(Boolean);
      let stdout = '';
      const errors: string[] = [];
      for (const path of paths) {
        const absolute = posix.resolve(cwd, path);
        const content = this.files.get(absolute);
        if (!content || this.readFailures.has(absolute)) {
          errors.push(`sha256sum: ${path}: ${content ? 'Permission denied' : 'No such file or directory'}`);
          continue;
        }
        stdout += `${createHash('sha256').update(content).digest('hex')}  ${path}\0`;
      }
      return { exitCode: errors.length > 0 ? 123 : 0, stdout, stderr: errors.join('\n') };
    }
    return { exitCode: 127, stdout: '', stderr: `${program}: not found` };
  }

  async spawn(command: string[], options: ExecOptions = {}): Promise<SandboxProcess> {
    if (this.stopped) throw new SandboxError('invalid', 'The sandbox has stopped.');
    this.spawns.push({ command, options });
    return this.onSpawn(command, options);
  }

  async writeFiles(files: SandboxFile[]): Promise<void> {
    for (const file of files) {
      const path = posix.resolve(this.workdir, file.path);
      this.#mkdir(posix.dirname(path));
      this.files.set(path, typeof file.content === 'string' ? new TextEncoder().encode(file.content) : file.content);
      if (file.readOnly) this.readOnly.add(path);
    }
  }

  async readFile(path: string, options: { maxBytes?: number } = {}): Promise<Uint8Array> {
    const absolute = posix.resolve(this.workdir, path);
    const failure = this.readFailures.get(absolute);
    if (failure) throw failure;
    const content = this.files.get(absolute);
    if (!content) throw new SandboxError('not_found', `No file at ${path} in the sandbox.`);
    if (options.maxBytes !== undefined && content.length > options.maxBytes) throw new SandboxError('too_large', `${absolute} is too large.`);
    return content;
  }

  async endpoint(port: number): Promise<string> {
    const url = this.endpoints.get(port);
    if (!url) throw new SandboxError('invalid', `Port ${port} was not published.`);
    return url;
  }

  async keep(until: Date): Promise<void> {
    if (this.stopped) throw new SandboxError('invalid', 'The sandbox has stopped.');
    this.keptUntil = until;
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  /** Test helper: the text of a file. */
  text(path: string): string | undefined {
    const content = this.files.get(posix.resolve(this.workdir, path));
    return content ? new TextDecoder().decode(content) : undefined;
  }

  /** Test helper: write a file as the agent would. */
  put(path: string, content: string): void {
    const absolute = posix.resolve(this.workdir, path);
    this.#mkdir(posix.dirname(absolute));
    this.files.set(absolute, new TextEncoder().encode(content));
  }

  #mkdir(path: string) {
    for (let current = path; current !== '/'; current = posix.dirname(current)) this.folders.add(current);
  }

  #find(cwd: string, args: string[]): string {
    const prune = new Set<string>();
    for (let i = 0; i < args.length; i++) if (args[i] === '-name' && args[i + 1]) prune.add(args[i + 1] as string);
    const records: string[] = [];
    for (const [path, content] of this.files) {
      if (!path.startsWith(`${cwd}/`)) continue;
      const relative = path.slice(cwd.length + 1);
      if (relative.split('/').some((segment) => prune.has(segment))) continue;
      records.push(`${content.length} ${relative}\0`);
    }
    return records.sort().join('');
  }
}

/** A provider that hands out FakeSandboxes and remembers the options it got. */
export class FakeSandboxProvider implements SandboxProvider {
  readonly kind = 'docker' as const;
  readonly created: { options: SandboxCreateOptions; sandbox: FakeSandbox }[] = [];
  configure: (sandbox: FakeSandbox, options: SandboxCreateOptions) => void = () => {};

  async create(options: SandboxCreateOptions): Promise<FakeSandbox> {
    const sandbox = new FakeSandbox({ id: `fake-${this.created.length + 1}`, ...(options.workdir ? { workdir: options.workdir } : {}) });
    this.configure(sandbox, options);
    this.created.push({ options, sandbox });
    return sandbox;
  }
}

function ok(stdout = ''): ExecResult {
  return { exitCode: 0, stdout, stderr: '' };
}
