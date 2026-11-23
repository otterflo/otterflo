// The interfaces from contracts/agent-runs.md, "Agent kinds". Additions to the contract are
// marked "Added": they are optional for callers, and the contract file lists them too.

export type Rule = 'allowed' | 'ask' | 'off';

/** Added: where a run's workspace files come from and go back to. */
export interface HarnessFiles {
  /** The storage service base URL, as the worker reaches it. */
  storageUrl: string;
  /** The workspace folder copied into `workdir`, such as "/Marketing/Spring launch". */
  folder: string;
  /** A storage token for the run. Tokens live 10 minutes, so return a current one each time. */
  token(): Promise<string>;
}

export interface HarnessRun {
  runId: string;
  instruction: string; // what to do, in plain words
  workdir: string; // the folder the agent works in, inside the sandbox
  /** `fastId` (added): the model for the agent's small, quick calls, such as Claude Code's small fast model. Default `id`. */
  model: { provider: string; id: string; apiKey?: string; baseUrl?: string; fastId?: string };
  mcpServers: { name: string; url: string; headers: Record<string, string> }[];
  rules: Record<string, Rule>; // by tool name, with '*' as the default
  budget: { maxCostCents: number; maxMinutes: number };
  /** Added: copy this folder in at the start and save changed files back at the end. */
  files?: HarnessFiles;
  /** Added: the sandbox's network for this run, over the harness's own default. */
  network?: SandboxNetwork;
}

export type HarnessEvent =
  | { type: 'message.delta'; text: string }
  | { type: 'step.started'; stepId: string; tool: { name: string; server: string }; title: string }
  | { type: 'step.finished'; stepId: string; status: 'ok' | 'error' | 'denied'; summary: string };

export interface ApprovalRequest {
  tool: string;
  title: string;
  details: string;
  /**
   * The tool's input, safe to show: secrets hidden, at most 64 KiB of JSON. Added: it carries
   * `inputTruncated: true` when some of it was cut, so a card can refuse Allow.
   */
  input: unknown;
}

export interface ApprovalDecision {
  decision: 'allow_once' | 'always_allow' | 'deny';
  message?: string;
  /** Added: nobody answered in time. `decision` is `deny`, and `message` tells the agent to carry on without the tool. */
  expired?: boolean;
}

export interface HarnessCallbacks {
  onEvent(event: HarnessEvent): void;
  requestApproval(request: ApprovalRequest): Promise<ApprovalDecision>;
  signal: AbortSignal; // aborts when the run is stopped or out of budget
}

export interface HarnessUsage {
  inputTokens: number;
  outputTokens: number;
  costCents: number;
}

export interface HarnessResult {
  status: 'finished' | 'failed' | 'stopped';
  summary: string;
  usage: HarnessUsage;
  changedFiles: string[]; // workspace paths
  /** Added: workspace paths someone else changed during the run. The agent's version was not saved. */
  conflicts?: string[];
  /** Added: files the agent changed or created that were not saved, with why (too large, a name the workspace refuses, over the run's limits). */
  skipped?: { path: string; reason: string }[];
  /** Added: workspace paths the agent deleted in the sandbox. They were kept in the workspace. */
  deleted?: string[];
  /**
   * Added: why the changed files could not be saved back, when the storage service or Docker
   * stayed out of reach. The sandbox is kept for a while so they can be recovered, and a run
   * that had finished counts as failed.
   */
  saveError?: string;
  /**
   * Added: what the run's summary says after the agent's words, such as that it stopped at its
   * limit for one turn. Apart from `summary`, of which the worker keeps only the first paragraph.
   */
  notes?: string[];
}

export interface Harness {
  id: string; // a harness id from packages/agent-registry
  run(run: HarnessRun, callbacks: HarnessCallbacks): Promise<HarnessResult>;
}

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  /** Added: bytes written to the command's standard input, which is then closed. */
  stdin?: string | Uint8Array;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Added: the output was longer than the provider keeps, so `stdout` or `stderr` is cut short. */
  truncated?: boolean;
}

/** Added: a file to write into a sandbox. */
export interface SandboxFile {
  /** Absolute, or relative to the sandbox's workdir. */
  path: string;
  content: string | Uint8Array;
  /** Permission bits. Default 0o644, or 0o640 for read-only files. */
  mode?: number;
  /** The sandbox user can read the file but not change it. Its folder must exist and be read-only too. */
  readOnly?: boolean;
}

/** Added: a process that keeps running, with its standard streams open. */
export interface SandboxProcess {
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  /** Resolves with the exit code when the process ends (-1 when it is not known). */
  exit: Promise<number>;
  /** Closes standard input and the streams. The process ends with the sandbox at the latest. */
  kill(): Promise<void>;
}

export interface Sandbox {
  id: string;
  workdir: string;
  exec(command: string[], options?: ExecOptions): Promise<ExecResult>;
  stop(): Promise<void>;
  /** Added: starts a process and returns its streams, for agents that speak over stdio (ACP). */
  spawn(command: string[], options?: Omit<ExecOptions, 'timeoutMs' | 'stdin'>): Promise<SandboxProcess>;
  /** Added: writes files, creating missing folders. */
  writeFiles(files: SandboxFile[]): Promise<void>;
  /**
   * Added: reads one file. Throws `SandboxError` with code `not_found` when it is missing, and
   * `too_large` when it is larger than `maxBytes` (the provider's default when unset).
   */
  readFile(path: string, options?: { maxBytes?: number }): Promise<Uint8Array>;
  /** Added: the base URL where the worker reaches `port` inside the sandbox. List it in `create({ ports })`. */
  endpoint(port: number): Promise<string>;
  /**
   * Added, optional: keeps the sandbox until `until` (its changed files could not be saved), so
   * the provider's clean-ups leave it alone until then. `stop` still removes it.
   */
  keep?(until: Date): Promise<void>;
}

/** Added: resource limits for one sandbox. */
export interface SandboxLimits {
  cpus?: number;
  memoryMb?: number;
  /** Most processes and threads at once. */
  pids?: number;
}

/**
 * A sandbox's network.
 * - `none`: no network at all.
 * - `internal` (added): only the provider's internal network, where the sandbox reaches the
 *   Otterflo MCP endpoint and the model proxy by name, and nothing else.
 * - `egress`: the internal network (when the provider has one) plus the internet.
 */
export type SandboxNetwork = 'none' | 'internal' | 'egress';

export interface SandboxCreateOptions {
  image?: string;
  env?: Record<string, string>;
  network?: SandboxNetwork;
  /** Added: the folder commands run in. Default: the image's working directory. */
  workdir?: string;
  /** Added: ports inside the sandbox the worker needs to reach, through `endpoint`. Needs a network. */
  ports?: number[];
  /** Added: limits for this sandbox, over the provider's defaults. */
  limits?: SandboxLimits;
  /** Added: labels to find the sandbox by, such as the run id. */
  labels?: Record<string, string>;
}

export interface SandboxProvider {
  kind: 'docker' | 'runner' | 'desktop' | 'hosted';
  create(options: SandboxCreateOptions): Promise<Sandbox>;
}
