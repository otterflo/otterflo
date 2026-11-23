// Coding agents (OpenCode, Claude Code, Codex) on this worker: the Docker sandbox provider, which
// agents have their image on the machine, and what the worker tells the API it can run.
import {
  CLAUDE_CODE,
  CODEX,
  createHarness,
  DEFAULT_SANDBOX_IMAGE,
  DockerSandboxProvider,
  dockerTarget,
  findDockerSocket,
  type Harness,
  HARNESS_IDS,
  type RunNetworks,
} from '@otterflo/sandbox';
import { hostname } from 'node:os';
import type { Redis } from 'ioredis';
import type { ApiClient } from '../api-client.js';
import type { Env } from '../env.js';
import { harnessKind } from '../kinds/harness-kind.js';
import type { AgentKind } from '../kinds/types.js';
import { describeError, type Logger } from '../log.js';
import { AGENTS_AVAILABLE_KEY, SANDBOX_REPORT } from '../protocol.js';
import type { ModelProxy } from '../proxy/model-proxy.js';

/** A report lasts this long; the worker renews it twice as often. */
export const AVAILABILITY_TTL_MS = 90_000;
/** Label on every sandbox this worker starts, to clean up after a restart. */
export const WORKER_LABEL = 'dev.otterflo.worker';

/** The default image of each harness this package can run (docker/Dockerfile in @otterflo/sandbox). */
export const DEFAULT_IMAGES: Record<string, string> = {
  opencode: DEFAULT_SANDBOX_IMAGE,
  'claude-code': CLAUDE_CODE.image,
  codex: CODEX.image,
};

/**
 * Each sandbox's own network, from the environment: the MCP gateway and this worker join it
 * under the host names sandboxes use (SANDBOX_MCP_URL and MODEL_PROXY_URL). Undefined without
 * SANDBOX_NETWORK=per-run.
 */
export function runNetworksFrom(env: Env): RunNetworks | undefined {
  if (env.SANDBOX_NETWORK !== 'per-run' || !env.SANDBOX_MCP_GATEWAY || !env.SANDBOX_MCP_URL || !env.MODEL_PROXY_URL) return undefined;
  const worker = env.SANDBOX_WORKER_CONTAINER ?? hostname();
  return {
    attach: [
      { container: env.SANDBOX_MCP_GATEWAY, alias: new URL(env.SANDBOX_MCP_URL).hostname },
      { container: worker, alias: new URL(env.MODEL_PROXY_URL).hostname },
    ],
    worker,
    subnets: env.SANDBOX_SUBNETS,
  };
}

/** `opencode=image,claude-code=image` over the defaults. */
export function parseImages(value: string | undefined): Record<string, string> {
  const images = { ...DEFAULT_IMAGES };
  for (const pair of (value ?? '').split(',')) {
    const [id, image] = pair.split('=').map((part) => part.trim());
    if (id && image) images[id] = image;
  }
  return images;
}

export interface CodingAgentsOptions {
  env: Env;
  proxy: ModelProxy;
  api: ApiClient;
  redis: Redis;
  log: Logger;
  /** Harnesses to run instead of the sandbox package's, for tests. They are always available. */
  harnesses?: Harness[];
}

/**
 * The coding agents this worker can run. With SANDBOX_PROVIDER=docker, an agent is available
 * while its image is on the Docker host (checked every minute, so building an image turns it
 * on without a restart). The worker reports what it can run to the API through Redis.
 */
export class CodingAgents {
  readonly kinds = new Map<string, AgentKind>();
  readonly provider: DockerSandboxProvider | null;
  private readonly options: CodingAgentsOptions;
  private readonly images: Record<string, string>;
  private readonly harnesses = new Map<string, Harness>();
  /** Docker answered at the last check, so this worker can start sandboxes. */
  private dockerUp = false;

  private constructor(options: CodingAgentsOptions, provider: DockerSandboxProvider | null) {
    this.options = options;
    this.provider = provider;
    this.images = parseImages(options.env.SANDBOX_IMAGES);
    for (const harness of options.harnesses ?? []) this.harnesses.set(harness.id, harness);
  }

  /** Null when this worker runs no coding agents (SANDBOX_PROVIDER=none and no test harnesses). */
  static async create(options: CodingAgentsOptions): Promise<CodingAgents | null> {
    const { env, log } = options;
    if (options.harnesses?.length) return new CodingAgents(options, null);
    if (env.SANDBOX_PROVIDER !== 'docker') return null;
    const target = env.DOCKER_HOST ? dockerTarget({ DOCKER_HOST: env.DOCKER_HOST }) : { socketPath: (await findDockerSocket()) ?? '/var/run/docker.sock' };
    const extraHosts = (env.SANDBOX_EXTRA_HOSTS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const runNetworks = runNetworksFrom(env);
    const provider = new DockerSandboxProvider({
      ...target,
      // Our images are built on this machine (docs/development.md); never pulled.
      pull: 'never',
      egressNetwork: env.SANDBOX_EGRESS_NETWORK,
      ...(runNetworks ? { runNetworks } : {}),
      ...(extraHosts.length ? { extraHosts } : {}),
    });
    if (!(await provider.engine.ping())) log.warn(`Coding agents: Docker is not reachable at ${provider.engine.address}. They stay off until it is.`);
    return new CodingAgents(options, provider);
  }

  /** Harness ids this worker can run now. */
  get available(): string[] {
    return [...this.kinds.keys()];
  }

  /** Checks the images and turns agents on or off. */
  async refresh(): Promise<void> {
    if (!this.provider) {
      for (const [id, harness] of this.harnesses) if (!this.kinds.has(id)) this.kinds.set(id, this.kind(harness));
      return;
    }
    const reachable = await this.provider.engine.ping();
    this.dockerUp = reachable;
    for (const id of HARNESS_IDS) {
      const image = this.images[id];
      let present = false;
      try {
        present = reachable && !!image && (await this.provider.hasImage(image));
      } catch (error) {
        this.options.log.warn(`Coding agents: could not check the image ${image}: ${describeError(error)}`);
      }
      if (present && !this.kinds.has(id)) {
        const harness = createHarness(id, {
          sandboxes: this.provider,
          images: this.images,
          // Each run picks its own network (src/kinds/harness-kind.ts); this is the fallback.
          network: 'internal',
          labels: { [WORKER_LABEL]: this.options.env.consumer },
          log: (message, details) => this.options.log.info(`Sandbox: ${message}${details ? ` ${JSON.stringify(details)}` : ''}`),
        });
        if (harness) {
          this.kinds.set(id, this.kind(harness));
          this.options.log.info(`Coding agents: ${id} is available (${image})`);
        }
      } else if (!present && this.kinds.has(id)) {
        this.kinds.delete(id);
        this.options.log.info(`Coding agents: ${id} is off: its image ${image} is not on this machine`);
      }
    }
  }

  /**
   * Tells the API what this worker can run, for the next 90 seconds, and drops lapsed reports:
   * each harness it can run, and `sandbox:docker` while Docker answers.
   */
  async report(): Promise<void> {
    const { redis, env } = this.options;
    const now = Date.now();
    const until = String(now + AVAILABILITY_TTL_MS);
    const mine = new Set([...this.available, ...(this.provider && this.dockerUp ? [SANDBOX_REPORT] : [])].map((id) => `${id}|${env.consumer}`));
    const reported = await redis.hgetall(AGENTS_AVAILABLE_KEY);
    const stale = Object.entries(reported)
      .filter(([field, at]) => Number(at) <= now || (field.endsWith(`|${env.consumer}`) && !mine.has(field)))
      .map(([field]) => field);
    const pipeline = redis.pipeline();
    if (stale.length) pipeline.hdel(AGENTS_AVAILABLE_KEY, ...stale);
    for (const field of mine) pipeline.hset(AGENTS_AVAILABLE_KEY, field, until);
    await pipeline.exec();
  }

  /** Takes this worker's reports back, when it stops. */
  async withdraw(): Promise<void> {
    const fields = [...this.available, SANDBOX_REPORT].map((id) => `${id}|${this.options.env.consumer}`);
    if (fields.length) await this.options.redis.hdel(AGENTS_AVAILABLE_KEY, ...fields);
  }

  /**
   * Removes the sandboxes this worker left behind when it last stopped. A sandbox kept after its
   * files could not be saved stays until its hour is up (`removeExpired`).
   */
  async removeLeftovers(): Promise<number> {
    if (!this.provider || !(await this.provider.engine.ping())) return 0;
    return this.provider.removeWhere({ [WORKER_LABEL]: this.options.env.consumer });
  }

  /**
   * Removes the kept sandboxes whose time is up, any worker's: their worker removes them on time
   * unless it stopped meanwhile.
   */
  async removeExpired(): Promise<number> {
    if (!this.provider || !(await this.provider.engine.ping())) return 0;
    return this.provider.removeExpiredKept();
  }

  /** Removes the sandbox of a run that ended without its worker (it crashed). */
  async removeRunSandbox(runId: string): Promise<void> {
    if (!this.provider || !(await this.provider.engine.ping())) return;
    await this.provider.removeWhere({ 'dev.otterflo.run': runId });
  }

  private kind(harness: Harness): AgentKind {
    const { env, proxy, api, log } = this.options;
    return harnessKind(harness, {
      proxy,
      api,
      devKeys: { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY, OPENAI_API_KEY: env.OPENAI_API_KEY },
      anthropicUrl: env.MODEL_PROXY_ANTHROPIC_URL,
      ...(env.SANDBOX_MCP_URL ? { mcpUrl: env.SANDBOX_MCP_URL } : {}),
      // Without a network per sandbox (a worker on the host), sandboxes need egress to reach the
      // host, which SANDBOX_EGRESS must allow (parseEnv insists). Without it no sandbox gets a
      // network at all, so none starts: it fails closed.
      networks: this.provider && !runNetworksFrom(env) ? (env.SANDBOX_EGRESS ? 'egress-only' : { egress: false }) : { egress: env.SANDBOX_EGRESS },
      log,
    });
  }
}
