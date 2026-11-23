import { StringDecoder } from 'node:string_decoder';
import type { AcpAgent } from '../agents/acp-agents.js';
import { runInSandbox, type WorkspaceOptions } from '../harness/lifecycle.js';
import { tailText } from '../text.js';
import type {
  Harness,
  HarnessCallbacks,
  HarnessResult,
  HarnessRun,
  SandboxFile,
  SandboxLimits,
  SandboxNetwork,
  SandboxProvider,
} from '../types.js';
import { AcpSession } from './session.js';

export interface AcpHarnessOptions {
  sandboxes: SandboxProvider;
  /** The agent: its image, command, sign-in and rules. See src/agents/acp-agents.ts. */
  agent: AcpAgent;
  /** Another image with the agent installed. Default: the agent's own. */
  image?: string;
  limits?: SandboxLimits;
  /** Extra environment for the sandbox, such as proxy settings. Never put secrets here. */
  env?: Record<string, string>;
  /** The sandbox's network: `internal` (the MCP endpoint and the model proxy only) or `egress`. Default `egress`. */
  network?: SandboxNetwork;
  /** More labels for each sandbox, such as the worker that starts it. */
  labels?: Record<string, string>;
  /** How long the agent may take to stop after a cancel. Default 15 seconds. */
  stopTimeoutMs?: number;
  workspace?: WorkspaceOptions;
  /** How long to keep a sandbox whose changed files could not be saved. Default one hour. */
  keepFailedMs?: number;
  fetch?: typeof fetch;
  log?: (message: string, details?: Record<string, unknown>) => void;
}

const STDERR_KEPT = 4_000;

/**
 * Any coding agent that speaks the Agent Client Protocol: one sandbox per run, with the agent
 * started in it over stdio. The worker is the ACP client.
 */
export class AcpHarness implements Harness {
  readonly id: string;
  readonly #o: AcpHarnessOptions;

  constructor(options: AcpHarnessOptions) {
    this.#o = options;
    this.id = options.agent.id;
  }

  async run(run: HarnessRun, callbacks: HarnessCallbacks): Promise<HarnessResult> {
    const { agent } = this.#o;
    const log = this.#o.log ?? (() => {});
    let env: Record<string, string> = {};
    let files: SandboxFile[] = [];
    return runInSandbox(
      {
        sandboxes: this.#o.sandboxes,
        image: this.#o.image ?? agent.image,
        harness: agent.id,
        log,
        ...(this.#o.limits ? { limits: this.#o.limits } : {}),
        ...(this.#o.env ? { env: this.#o.env } : {}),
        ...(this.#o.network ? { network: this.#o.network } : {}),
        ...(this.#o.labels ? { labels: this.#o.labels } : {}),
        // The agent's own settings never come from the workspace's files, nor go back to them.
        ...(this.#o.workspace || agent.leaveOut
          ? { workspace: { ...this.#o.workspace, leaveOut: [...(this.#o.workspace?.leaveOut ?? []), ...(agent.leaveOut ?? [])] } }
          : {}),
        ...(this.#o.keepFailedMs !== undefined ? { keepFailedMs: this.#o.keepFailedMs } : {}),
        ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}),
      },
      run,
      callbacks,
      async (context) => {
        if (files.length > 0) await context.sandbox.writeFiles(files);
        // Secrets go to the agent's process only, never into the container's configuration.
        const process = await context.sandbox.spawn(agent.command, { env, cwd: run.workdir });
        // Decoded as a stream, so a character split across two chunks stays whole.
        const decoder = new StringDecoder('utf8');
        let stderr = '';
        process.stderr.on('data', (chunk: Buffer | string) => {
          stderr = tailText(stderr + (typeof chunk === 'string' ? chunk : decoder.write(chunk)), STDERR_KEPT);
        });
        try {
          const session = new AcpSession({
            input: process.stdout,
            output: process.stdin,
            agent,
            run,
            callbacks: context.callbacks,
            stop: context.stop,
            stopReason: context.stopReason,
            stopTimeoutMs: this.#o.stopTimeoutMs ?? 15_000,
            usage: context.usage,
            log,
            stderr: () => stderr,
          });
          return await session.execute();
        } finally {
          await process.kill().catch(() => undefined);
        }
      },
      () => {
        if (agent.providers.length > 0 && !agent.providers.includes(run.model.provider)) {
          throw new Error(`${agent.name} only runs ${agent.providers.join(' or ')} models. Pick one of those, or another agent.`);
        }
        env = agent.env(run);
        files = agent.files?.(run) ?? [];
      },
    );
  }
}
