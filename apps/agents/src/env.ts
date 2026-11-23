// Environment variables of the agent worker (docs/development.md lists them all).
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { parseEnv as parseDotenv } from 'node:util';
import { z } from 'zod';

const httpUrl = z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, ''));

/** `true` or `false`, in any case. */
const flag = (fallback: boolean) =>
  z
    .preprocess((value) => (typeof value === 'string' ? value.trim().toLowerCase() : value), z.enum(['true', 'false'], { error: 'must be true or false' }))
    .default(fallback ? 'true' : 'false')
    .transform((value) => value === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** The product API, as this worker reaches it (the internal context endpoint). */
  API_INTERNAL_URL: httpUrl.default('http://localhost:4302'),
  /** Shared secret for the API's /internal/runs routes. Must match the API's. */
  AGENTS_SERVICE_TOKEN: z.string().min(16, 'must be at least 16 characters'),
  REDIS_URL: z.string().min(1),
  /** Postgres. The worker's state (Mastra's included) lives in the `agents` schema. */
  DATABASE_URL: z.string().min(1),
  AGENTS_DB_SCHEMA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/, 'lowercase letters, digits and "_" only')
    .default('agents'),
  /** Runs one worker works on at once. Resumes after an approval don't wait for a free slot. */
  AGENTS_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(4),
  /** This worker's name in the Redis consumer groups. Keep it stable across restarts. */
  AGENTS_CONSUMER: z.string().min(1).optional(),
  /**
   * Whether runs may call model endpoints on private networks (loopback, private, link-local),
   * such as a local model server. On by default for self-hosting. Keep it the same as the API's.
   */
  ALLOW_PRIVATE_MODEL_ENDPOINTS: flag(true),
  /** Development only: used when a workspace has no provider for a run's model. */
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // --- Coding agents (OpenCode, Claude Code, Codex) in sandboxes ------------------------------
  /**
   * Who runs coding agents' runs. `ts` (the default): this worker. `rust`: the Rust runner
   * (apps/runner), and this worker skips them and runs no coding agents. The built-in agent's
   * runs stay here either way.
   */
  CODING_RUNNER: z.enum(['ts', 'rust'], { error: 'must be ts or rust' }).default('ts'),
  /**
   * Where coding agents run. `docker`: one container per run, through the Docker Engine API
   * (DOCKER_HOST, or the usual socket). `none` (the default): this worker runs no coding agents,
   * and the API keeps them off.
   */
  SANDBOX_PROVIDER: z.enum(['none', 'docker']).default('none'),
  /** A Docker host such as unix:///var/run/docker.sock or tcp://docker-proxy:2375. Default: the usual socket. */
  DOCKER_HOST: z.string().optional(),
  /**
   * `per-run`: each sandbox gets an internal network of its own, made and removed with it, where
   * it reaches only the MCP gateway (SANDBOX_MCP_GATEWAY) and this worker's model proxy
   * (docs/development.md, "Sandboxes"). Unset: sandboxes use the egress network, with the
   * internet, and the worker reaches them through ports published on 127.0.0.1 (a worker on the
   * host). That needs SANDBOX_EGRESS=true, set on purpose: without it the worker won't start.
   */
  SANDBOX_NETWORK: z.enum(['per-run'], { error: 'must be per-run (each sandbox gets a network of its own), or unset' }).optional(),
  /** The MCP gateway's container, by name or id. Each sandbox's network gets it, as the host of SANDBOX_MCP_URL. */
  SANDBOX_MCP_GATEWAY: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/, 'a Docker container name or id').optional(),
  /**
   * The container this worker runs in, by name or id. Each sandbox's network gets it, as the host
   * of MODEL_PROXY_URL. Default: this machine's host name, which is the container's id in Docker.
   */
  SANDBOX_WORKER_CONTAINER: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/, 'a Docker container name or id').optional(),
  /** Where the sandbox networks' /28 subnets come from. */
  SANDBOX_SUBNETS: z.string().default('10.213.0.0/16'),
  /**
   * The most a sandbox may reach: true lets runs whose `webfetch` rule is Allowed reach the
   * internet ("egress"). Default false: no sandbox does.
   */
  SANDBOX_EGRESS: flag(false),
  /** The bridge network for egress, created when missing with traffic between sandboxes off. */
  SANDBOX_EGRESS_NETWORK: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/, 'a Docker network name').default('otterflo-sandbox-egress'),
  /** The Otterflo MCP endpoint as sandboxes reach it, such as http://mcp.otterflo.internal/mcp. Default: the context's. */
  SANDBOX_MCP_URL: httpUrl.optional(),
  /** Extra /etc/hosts entries for sandboxes, comma-separated, such as host.docker.internal:host-gateway. */
  SANDBOX_EXTRA_HOSTS: z.string().optional(),
  /** Images by harness id, over the defaults: `opencode=otterflo-sandbox:opencode-2.3.2,claude-code=…`. */
  SANDBOX_IMAGES: z.string().optional(),
  /** Where the model proxy listens. Use 0.0.0.0 in a container, so sandboxes can reach it. */
  MODEL_PROXY_HOST: z.string().min(1).default('127.0.0.1'),
  /** 0 picks a free port (tests). */
  MODEL_PROXY_PORT: z.coerce.number().int().min(0).max(65535).default(4310),
  /** The model proxy as sandboxes reach it, such as http://models.otterflo.internal:4310. Needed with SANDBOX_PROVIDER=docker. */
  MODEL_PROXY_URL: httpUrl.optional(),
  /** Where the model proxy sends Anthropic calls. Default the Anthropic API; tests point it at a scripted model. */
  MODEL_PROXY_ANTHROPIC_URL: httpUrl.default('https://api.anthropic.com'),
});

export type Env = z.infer<typeof envSchema> & { consumer: string };

/** Parses the environment. Empty values count as unset. Throws one error listing every problem. */
export function parseEnv(raw: Record<string, unknown>): Env {
  const cleaned = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== '' && value !== undefined));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  ${issue.path.join('.') || 'env'}: ${issue.message}`);
    throw new Error(`Invalid environment (see apps/agents/.env.example):\n${problems.join('\n')}`);
  }
  const missing: string[] = [];
  if (result.data.SANDBOX_PROVIDER === 'docker' && !result.data.MODEL_PROXY_URL) {
    missing.push('MODEL_PROXY_URL: set it to the model proxy as sandboxes reach it, with SANDBOX_PROVIDER=docker');
  }
  if (result.data.SANDBOX_NETWORK === 'per-run') {
    if (!result.data.SANDBOX_MCP_GATEWAY) missing.push("SANDBOX_MCP_GATEWAY: name the MCP gateway's container, with SANDBOX_NETWORK=per-run");
    if (!result.data.SANDBOX_MCP_URL) missing.push('SANDBOX_MCP_URL: set it to the MCP gateway as sandboxes reach it, with SANDBOX_NETWORK=per-run');
  } else if (result.data.SANDBOX_PROVIDER === 'docker' && result.data.CODING_RUNNER !== 'rust' && !result.data.SANDBOX_EGRESS) {
    // Without a network of their own, sandboxes reach this worker only through the internet's
    // network. That is never the default: it fails closed.
    missing.push(
      'SANDBOX_NETWORK: set it to per-run, so each sandbox gets a network of its own. A worker on the host can set SANDBOX_EGRESS=true instead, and every sandbox then reaches the internet',
    );
  }
  if (missing.length) throw new Error(`Invalid environment (see apps/agents/.env.example):\n${missing.map((line) => `  ${line}`).join('\n')}`);
  return { ...result.data, consumer: result.data.AGENTS_CONSUMER ?? `agents-${hostname()}` };
}

/** Loads a .env file into the environment. Values already set win, as in the API. */
export function loadDotenv(path: string): void {
  if (!existsSync(path)) return;
  for (const [key, value] of Object.entries(parseDotenv(readFileSync(path, 'utf8')))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
