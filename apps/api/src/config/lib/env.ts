// Environment variables of the product API (docs/development.md lists them all).
// Framework-free, so the TypeORM CLI and the tests can use it too.
import { z } from 'zod';

/** Comma-separated values ("a, b") as a list. */
const list = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) =>
    (Array.isArray(value) ? value : (value ?? '').split(','))
      .map((item) => item.trim())
      .filter(Boolean),
  );

const httpUrl = z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, ''));

/** `true` or `false`, in any case. */
const flag = (fallback: boolean) =>
  z
    .preprocess((value) => (typeof value === 'string' ? value.trim().toLowerCase() : value), z.enum(['true', 'false'], { error: 'must be true or false' }))
    .default(fallback ? 'true' : 'false')
    .transform((value) => value === 'true');

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4302),
    /** Public URL of this API, e.g. http://api.otterflo.localhost:4300. Better Auth's base URL. */
    API_PUBLIC_URL: httpUrl,
    /** The web app. Invitation links point here. */
    WEB_URL: httpUrl,
    /** Browser origins allowed to call the API with credentials (CORS and Better Auth trusted origins). */
    CORS_ORIGINS: list,
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    /** Parent domain for cookies shared across subdomains (otterflo.localhost). Unset: host-only cookies. */
    AUTH_COOKIE_DOMAIN: z.string().optional(),
    AUTH_COOKIE_PREFIX: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, "_" and "-" only')
      .default('otterflo'),
    /** Signs sessions and derives the key that encrypts signing keys at rest. */
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'must be at least 32 characters. Generate one with: openssl rand -base64 32'),
    /** Express "trust proxy": loopback, uniquelocal, a hop count, true/false, or a list of addresses. */
    TRUST_PROXY: z.string().default('loopback'),
    /** The storage service, as this API reaches it (internal and public routes). */
    STORAGE_INTERNAL_URL: httpUrl,
    /** The storage service, as clients reach it. Returned with every storage token. */
    STORAGE_PUBLIC_URL: httpUrl,
    STORAGE_SERVICE_TOKEN: z.string().min(1),
    /**
     * Shared secret the runner (apps/runner) sends to /internal/runs. Unset: the API still
     * queues runs, but refuses the runner, so no run gets past "queued".
     */
    AGENTS_SERVICE_TOKEN: z.string().min(16, 'must be at least 16 characters').optional(),
    /**
     * This API as services inside the network reach it, such as the runner and its sandboxes' MCP clients.
     * Defaults to API_PUBLIC_URL.
     */
    API_INTERNAL_URL: httpUrl.optional(),
    /**
     * The design renderer (apps/design-renderer), on its internal network: design screenshots and
     * PNG, JPEG, PDF and slides exports. Unset: those answer 503; SVG exports still work. Calls are
     * signed with a key derived from STORAGE_SERVICE_TOKEN (contracts/design.md).
     */
    DESIGN_RENDERER_URL: httpUrl.optional(),
    /**
     * Whether model providers may use addresses on private networks (loopback, private, link-local),
     * such as a local model server. On by default for self-hosting; turn it off on shared servers.
     */
    ALLOW_PRIVATE_MODEL_ENDPOINTS: flag(true),
    /**
     * How long the MCP server holds an agent run's tool call under Ask while it waits for the
     * person's approval. After it, the agent gets a tool error it can act on. Default 5 minutes;
     * at most 9, so it stays below the agents' own MCP call timeout (10 minutes).
     */
    MCP_APPROVAL_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(540).default(300),
    /**
     * Development only: coding agent ids to treat as verified, comma-separated (`codex`), to try
     * an agent end to end before the registry marks it verified. Ignored when NODE_ENV is production.
     */
    DEV_VERIFIED_AGENTS: list,
    /**
     * Included models (contracts/agent-runs.md, "Model resolution and included models"): models the
     * deployment includes for workspaces without a provider of their own. Off unless the provider is
     * set. The key lives here only: never in the database, never returned, never sent to a remote runner.
     */
    INCLUDED_MODELS_PROVIDER: z.enum(['anthropic', 'openai', 'google', 'mistral', 'openai-compatible']).optional(),
    INCLUDED_MODELS_API_KEY: z.string().optional(),
    INCLUDED_MODELS_BASE_URL: httpUrl.optional(),
    /** Comma-separated; the first is a new workspace's default model. */
    INCLUDED_MODELS: list,
    INCLUDED_FAST_MODEL: z.string().optional(),
    /** For included models the runner's price table doesn't have, US dollars per million tokens. */
    INCLUDED_PRICE_INPUT_USD_PER_MTOK: z.coerce.number().min(0).max(1000).optional(),
    INCLUDED_PRICE_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).max(1000).optional(),
    /** Each workspace's included allowance a calendar month, in cents (contracts/spend.md, "Included AI"). */
    INCLUDED_MONTHLY_CENTS: z.coerce.number().int().min(0).max(100_000_000).default(500),
    /** The whole deployment's included spend a day (UTC), in cents. */
    INCLUDED_DAILY_CENTS: z.coerce.number().int().min(0).max(1_000_000_000).default(10_000),
    /** smtp://host:port. Unset: emails are written to the log instead. */
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().min(3).default('Otterflo <hello@otterflo.localhost>'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
  })
  .refine((env) => !!env.GOOGLE_CLIENT_ID === !!env.GOOGLE_CLIENT_SECRET, {
    message: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    path: ['GOOGLE_CLIENT_SECRET'],
  })
  .refine((env) => !env.INCLUDED_MODELS_PROVIDER || env.INCLUDED_MODELS.length > 0, {
    message: 'list the included models (INCLUDED_MODELS) for INCLUDED_MODELS_PROVIDER',
    path: ['INCLUDED_MODELS'],
  })
  .refine((env) => env.INCLUDED_MODELS_PROVIDER !== 'openai-compatible' || !!env.INCLUDED_MODELS_BASE_URL, {
    message: 'openai-compatible included models need INCLUDED_MODELS_BASE_URL',
    path: ['INCLUDED_MODELS_BASE_URL'],
  })
  .refine((env) => !env.INCLUDED_MODELS_PROVIDER || env.INCLUDED_MODELS_PROVIDER === 'openai-compatible' || !!env.INCLUDED_MODELS_API_KEY, {
    message: 'included models need INCLUDED_MODELS_API_KEY',
    path: ['INCLUDED_MODELS_API_KEY'],
  })
  .refine((env) => !env.INCLUDED_MODELS_BASE_URL || env.INCLUDED_MODELS_PROVIDER === 'openai' || env.INCLUDED_MODELS_PROVIDER === 'openai-compatible', {
    message: 'INCLUDED_MODELS_BASE_URL is for openai and openai-compatible included models',
    path: ['INCLUDED_MODELS_BASE_URL'],
  });

export type Env = z.infer<typeof envSchema>;

/** Parses the environment. Empty values count as unset. Throws one error listing every problem. */
export function parseEnv(raw: Record<string, unknown>): Env {
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== '' && value !== undefined),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  ${issue.path.join('.') || 'env'}: ${issue.message}`);
    throw new Error(`Invalid environment (see apps/api/.env.example):\n${problems.join('\n')}`);
  }
  return result.data;
}

/** Origins trusted for credentialed browser requests: CORS_ORIGINS plus the web app. */
export function trustedOrigins(env: Env): string[] {
  return [...new Set([...env.CORS_ORIGINS, new URL(env.WEB_URL).origin])];
}

/** TRUST_PROXY as Express expects it. */
export function trustProxySetting(value: string): boolean | number | string {
  const trimmed = value.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false' || trimmed === '') return false;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}
