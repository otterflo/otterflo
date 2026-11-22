import { randomBytes } from 'node:crypto';
import { errorMessage } from '../errors.js';
import { runInSandbox, StoppedError } from '../harness/lifecycle.js';
import type {
  Harness,
  HarnessCallbacks,
  HarnessResult,
  HarnessRun,
  Sandbox,
  SandboxLimits,
  SandboxNetwork,
  SandboxProvider,
} from '../types.js';
import type { WorkspaceLimits } from '../workspace/sync.js';
import { OpencodeClient } from './client.js';
import { CONFIG_PATH, INSTRUCTIONS_PATH, buildConfig, buildInstructions, opencodeModel } from './config.js';
import { planPermissions, type PermissionPlan } from './permissions.js';
import { OpencodeSession } from './session.js';
import { DEFAULT_SANDBOX_IMAGE, OPENCODE_PORT } from './version.js';

export interface OpencodeHarnessOptions {
  /** Where runs get their sandbox. OpenCode needs a network, to reach the model and the worker. */
  sandboxes: SandboxProvider;
  /** An image with OpenCode installed. Default: the `opencode` target of docker/Dockerfile. */
  image?: string;
  limits?: SandboxLimits;
  /** Extra environment for the sandbox, such as proxy settings. Never put secrets here. */
  env?: Record<string, string>;
  /** The sandbox's network: `internal` (the MCP endpoint and the model proxy only) or `egress`. Default `egress`. */
  network?: SandboxNetwork;
  /** More labels for each sandbox, such as the worker that starts it. */
  labels?: Record<string, string>;
  /** How long OpenCode may take to start. Default one minute. */
  startTimeoutMs?: number;
  /** How long to wait for OpenCode to confirm a stop. Default 15 seconds. */
  stopTimeoutMs?: number;
  workspace?: {
    /** Names never saved back. Default: `.git`, `node_modules` and similar. */
    exclude?: string[];
    /** Delete files in storage that the agent deleted. Default false. */
    applyDeletes?: boolean;
    limits?: WorkspaceLimits;
  };
  fetch?: typeof fetch;
  log?: (message: string, details?: Record<string, unknown>) => void;
}

const LOG_PATH = '/tmp/otterflo-opencode.log';

/**
 * Starts `opencode serve` in the background and returns at once. `--stdio` keeps the
 * password out of the environment OpenCode gives its tools, and keeps the server up while
 * its standard input is open, which `tail -f /dev/null` holds open for the sandbox's life.
 */
const START_SCRIPT = `(env -u OPENCODE_PASSWORD tail -f /dev/null | opencode serve --stdio --hostname 0.0.0.0 --port "$1") >${LOG_PATH} 2>&1 </dev/null &`;

/**
 * OpenCode through its HTTP API (`opencode serve`): one sandbox and one session per run. It
 * gives richer events than ACP (exit codes, tokens and cost per step, a reason with every
 * denial), session-level permission rules, and a server the worker can reconnect to.
 */
export class OpencodeHarness implements Harness {
  readonly id = 'opencode';
  readonly #o: OpencodeHarnessOptions;

  constructor(options: OpencodeHarnessOptions) {
    this.#o = options;
  }

  async run(run: HarnessRun, callbacks: HarnessCallbacks): Promise<HarnessResult> {
    const log = this.#o.log ?? (() => {});
    let plan: PermissionPlan = { permissions: [], policies: [] };
    let model = { providerID: '', id: '' };
    let config: Record<string, unknown> = {};
    return runInSandbox(
      {
        sandboxes: this.#o.sandboxes,
        image: this.#o.image ?? DEFAULT_SANDBOX_IMAGE,
        ports: [OPENCODE_PORT],
        harness: this.id,
        log,
        ...(this.#o.limits ? { limits: this.#o.limits } : {}),
        ...(this.#o.env ? { env: this.#o.env } : {}),
        ...(this.#o.network ? { network: this.#o.network } : {}),
        ...(this.#o.labels ? { labels: this.#o.labels } : {}),
        ...(this.#o.workspace ? { workspace: this.#o.workspace } : {}),
        ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}),
      },
      run,
      callbacks,
      async (context) => {
        await context.sandbox.writeFiles([
          { path: CONFIG_PATH, content: JSON.stringify(config, null, 2), readOnly: true },
          { path: INSTRUCTIONS_PATH, content: buildInstructions(run), readOnly: true },
        ]);
        const password = randomBytes(24).toString('base64url');
        const client = await this.#start(context.sandbox, password, context.stop);
        if (context.stop.aborted) throw new StoppedError();
        const session = new OpencodeSession({
          client,
          run,
          callbacks: context.callbacks,
          permissions: plan.permissions,
          model,
          stop: context.stop,
          stopReason: context.stopReason,
          stopTimeoutMs: this.#o.stopTimeoutMs ?? 15_000,
          log,
        });
        session.onUsage = context.usage;
        return session.execute();
      },
      () => {
        plan = planPermissions(run.rules ?? {}, run.mcpServers ?? []);
        model = opencodeModel(run.model);
        config = buildConfig(run, plan);
      },
    );
  }

  /** Starts OpenCode in the sandbox and waits until its API answers. */
  async #start(sandbox: Sandbox, password: string, stop: AbortSignal): Promise<OpencodeClient> {
    const started = await sandbox.exec(['sh', '-c', START_SCRIPT, 'sh', String(OPENCODE_PORT)], {
      env: { OPENCODE_PASSWORD: password, OPENCODE_CONFIG: CONFIG_PATH },
      timeoutMs: 30_000,
    });
    if (started.exitCode !== 0) throw new Error(`OpenCode did not start: ${started.stderr.trim() || `exit code ${started.exitCode}`}`);

    const client = new OpencodeClient({
      baseUrl: await sandbox.endpoint(OPENCODE_PORT),
      password,
      ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}),
    });
    const deadline = Date.now() + (this.#o.startTimeoutMs ?? 60_000);
    let lastError: unknown;
    while (Date.now() < deadline && !stop.aborted) {
      try {
        await client.info();
        return client;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (stop.aborted) throw new StoppedError();
    const tail = await sandbox.exec(['tail', '-n', '20', LOG_PATH]).catch(() => undefined);
    const output = tail?.stdout.trim();
    throw new Error(`OpenCode did not answer in time (${errorMessage(lastError)}).${output ? ` Its log ends with: ${output}` : ''}`);
  }
}
