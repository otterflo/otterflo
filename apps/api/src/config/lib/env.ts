// Environment variables of the product API (docs/development.md lists them all).
// Framework-free, so the TypeORM CLI and the tests can use it too.
import { z } from 'zod';
import { ENCRYPTION_KEYS_ENV, EncryptionKeysError, type KeySpec, parseEncryptionKeys } from '../../encryption/lib/key-specs.js';
import { IMAGE_MODELS } from '../../images/lib/image-models.js';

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
    /**
     * IAM database authentication for Amazon RDS and Aurora (docs/self-hosting/database.md):
     * every Postgres connection signs a short-lived token with the instance's AWS role
     * instead of a password. DATABASE_URL then names the user without a password, with
     * `sslmode=verify-full`. Off: the password in DATABASE_URL, as in development.
     */
    DATABASE_IAM_AUTH: flag(false),
    /** The region the tokens are signed for. Defaults to AWS_REGION, then AWS_DEFAULT_REGION. */
    DATABASE_IAM_REGION: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'an AWS region, such as us-east-2').optional(),
    AWS_REGION: z.string().optional(),
    AWS_DEFAULT_REGION: z.string().optional(),
    /**
     * The keyring (docs/self-hosting/encryption-keys.md): `kid:key` entries, newest first, or `kid:kms:<ciphertext>`
     * on AWS. The first seals and signs, all of them open. Unset: keys derived from BETTER_AUTH_SECRET, as before.
     * A bad entry stops the API, naming the entry, never its value.
     */
    ENCRYPTION_KEYS: z
      .string()
      .optional()
      .transform((raw, ctx): KeySpec[] => {
        try {
          return parseEncryptionKeys(raw);
        } catch (error) {
          const message = error instanceof EncryptionKeysError ? error.message.replace(`${ENCRYPTION_KEYS_ENV} `, '') : 'not a list of kid:key entries';
          ctx.addIssue({ code: 'custom', message });
          return z.NEVER;
        }
      }),
    /** Optional: the KMS key ENCRYPTION_KEYS' `kms:` entries must have been wrapped by (its ARN, id or alias). */
    ENCRYPTION_KMS_KEY_ID: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1),
    /** Parent domain for cookies shared across subdomains (otterflo.localhost). Unset: host-only cookies. */
    AUTH_COOKIE_DOMAIN: z.string().optional(),
    AUTH_COOKIE_PREFIX: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, "_" and "-" only')
      .default('otterflo'),
    /**
     * Better Auth's secret: signs sessions and seals what Better Auth stores. Without ENCRYPTION_KEYS,
     * also the root of the keys of everything else the API seals and signs.
     */
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'must be at least 32 characters. Generate one with: openssl rand -base64 32'),
    /**
     * Better Auth's own rate limits (sign-in, sign-up, email codes, password resets), counted in Redis
     * so every instance shares them: `on` or `off`. Unset: on in production only, as Better Auth has it.
     */
    AUTH_RATE_LIMIT: z.enum(['on', 'off']).optional(),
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
     * The renderer (apps/renderer), on its internal network: design screenshots and
     * PNG, JPEG, PDF and slides exports. Unset: those answer 503; SVG exports still work. Calls are
     * signed with a key derived from STORAGE_SERVICE_TOKEN (contracts/design.md).
     */
    RENDERER_URL: httpUrl.optional(),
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
     * How long a session (contracts/agent-runs.md, "Sessions") lasts without a run: then the next
     * run starts a new one. Set it the same as the runner's SESSION_TTL_HOURS. Default a day.
     */
    SESSION_TTL_HOURS: z.coerce.number().min(0.01).max(24 * 30).default(24),
    /**
     * People's cloud machines (contracts/agent-runs.md, "A person's cloud machine"): Claude Code on a
     * person's own Claude plan, in an E2B sandbox of their own. Needs an E2B runner with MACHINES=on.
     */
    MACHINES: flag(false),
    /**
     * The workspaces that get cloud machines while MACHINES is on: ids or slugs, comma-separated.
     * Empty: every workspace, as MACHINES alone says.
     */
    MACHINES_WORKSPACES: list,
    /**
     * The workspaces whose runs on this server's own runners may reach the internet (a `webfetch`
     * rule of Allowed, under the runner's SANDBOX_EGRESS): ids or slugs, comma-separated. Any other
     * workspace's runs there get `webfetch` Off. Empty: every workspace, as SANDBOX_EGRESS alone says.
     */
    SANDBOX_EGRESS_WORKSPACES: list,
    /**
     * At most this many sandboxes of one workspace run at once on this server's own runners; its
     * other runs wait, queued, for a place. 0: no limit. Unset: 2 on hosted Otterflo
     * (OTTERFLO_CLOUD_SERVICE_TOKEN), no limit on a self-hosted server.
     */
    WORKSPACE_SANDBOX_LIMIT: z.coerce.number().int().min(0).max(10_000).optional(),
    /**
     * At most this many of one person's runs take this server's own sandboxes at once, across their
     * workspaces. 0: no limit. Unset: 2 on hosted Otterflo, no limit on a self-hosted server.
     */
    PERSON_SANDBOX_LIMIT: z.coerce.number().int().min(0).max(10_000).optional(),
    /**
     * At most this many workspaces one person owns: making another answers 403. 0: no limit.
     * Unset: 3 on hosted Otterflo, no limit on a self-hosted server.
     */
    WORKSPACES_PER_PERSON: z.coerce.number().int().min(0).max(10_000).optional(),
    /** A machine unused this many days is forgotten, with a sign-out first. Set it the same as the runner's. */
    MACHINE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    /**
     * This API instance as the runner reaches it, for the sign-in terminals it holds (each runner
     * connects to the instance holding the person's stream). Defaults to API_INTERNAL_URL.
     */
    API_INSTANCE_URL: httpUrl.optional(),
    /**
     * Scheduled routine firings start up to this many seconds after their slot, a fixed delay per
     * routine (contracts/routines.md, "Schedule"), so firings at :00 don't all start at once. 0: none.
     */
    ROUTINE_JITTER_SECONDS: z.coerce.number().int().min(0).max(3600).default(120),
    /**
     * Memory (contracts/memory.md, "Settings"): the feature on this server; how long a chat or task
     * stays quiet before extraction reads it, and the longest a window waits; the run-start budget
     * in tokens; extraction calls a person's work may make a day; embeddings (phase 2, off).
     */
    MEMORY_ENABLED: flag(true),
    MEMORY_QUIET_MINUTES: z.coerce.number().min(0).max(24 * 60).default(10),
    MEMORY_MAX_WAIT_MINUTES: z.coerce.number().min(0).max(7 * 24 * 60).default(120),
    MEMORY_LOAD_TOKENS: z.coerce.number().int().min(0).max(20_000).default(1500),
    MEMORY_EXTRACTIONS_PER_PERSON_PER_DAY: z.coerce.number().int().min(0).max(10_000).default(40),
    MEMORY_EMBEDDINGS: z.enum(['off', 'openai-compatible', 'otterflo-cloud']).default('off'),
    // Skills (contracts/skills.md, "Settings").
    SKILLS_ENABLED: flag(true),
    SKILLS_LIST_TOKENS: z.coerce.number().int().min(0).max(20_000).default(1000),
    SKILLS_MATERIALIZE_MAX: z.coerce.number().int().min(0).max(500).default(60),
    SKILLS_IMPORTS: z.string().trim().toLowerCase().regex(/^(none|github|upload|github,upload|upload,github)$/).default('github,upload'),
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
    /**
     * Image models the included Google key may make images with, for generate_image
     * (contracts/model-routing.md, "Images"): comma-separated, such as `gemini-nano-banana-3`. Off
     * when empty: an operator who includes text models doesn't pay for images unless they say so.
     */
    INCLUDED_IMAGE_MODELS: list,
    /** For included models the price table (packages/model-prices) doesn't have, US dollars per million tokens. */
    INCLUDED_PRICE_INPUT_USD_PER_MTOK: z.coerce.number().min(0).max(1000).optional(),
    INCLUDED_PRICE_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).max(1000).optional(),
    /** Each workspace's included allowance a calendar month, in cents (contracts/spend.md, "Included AI"). */
    INCLUDED_MONTHLY_CENTS: z.coerce.number().int().min(0).max(100_000_000).default(500),
    /** The whole deployment's included spend a day (UTC), in cents. */
    INCLUDED_DAILY_CENTS: z.coerce.number().int().min(0).max(1_000_000_000).default(10_000),
    /**
     * Auto's decision model (contracts/model-routing.md, "Classifier"): TypeSafe's Jev, on with
     * ROUTER_CLASSIFIER_KEY alone. Read as plain text and checked by routerClassifierFrom: a setting
     * that is partial, unknown or invalid turns the classifier off with a warning, and Auto uses its
     * heuristic. It never stops the API. The key lives here only: never stored, returned or logged,
     * and it reaches only a server runner's model proxy, in a run's context, never a sandbox.
     */
    ROUTER_CLASSIFIER_PROVIDER: z.string().optional(),
    ROUTER_CLASSIFIER_MODEL: z.string().optional(),
    ROUTER_CLASSIFIER_BASE_URL: z.string().optional(),
    ROUTER_CLASSIFIER_KEY: z.string().optional(),
    /** No longer read (Jev is priced per token in the price table): set, it only logs a warning. */
    ROUTER_CLASSIFIER_CENTS_PER_CALL: z.string().optional(),
    /** smtp://host:port. Unset: emails are written to the log instead. */
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().min(3).default('Otterflo <hello@otterflo.localhost>'),
    /**
     * Where replies go (contracts/product-api.md, "Reply-To"): the Reply-To of every email. Unset:
     * SUPPORT_EMAIL, then ALERTS_EMAIL; with none of the three, no Reply-To.
     */
    MAIL_REPLY_TO: z.email('must be an email address').optional(),
    /** The deployment's support inbox: people's feedback (hosted), and the default Reply-To. Unset: ALERTS_EMAIL. */
    SUPPORT_EMAIL: z.email('must be an email address').optional(),
    /** The deployment operator's alerts address (hosted: where its alarms go). */
    ALERTS_EMAIL: z.email('must be an email address').optional(),
    /**
     * Email caps (contracts/product-api.md, "Email caps"), counted in Redis. 0: no cap. Unset, the
     * first three are 5, 30 and 100 where the sign-in limits are on (AUTH_RATE_LIMIT, else production)
     * and off elsewhere. Sign-in codes to one address an hour; codes asked for from one client
     * address an hour; invitations one workspace sends a day.
     */
    MAIL_CODES_PER_ADDRESS_HOUR: z.coerce.number().int().min(0).max(1000).optional(),
    MAIL_CODES_PER_CLIENT_HOUR: z.coerce.number().int().min(0).max(100_000).optional(),
    MAIL_INVITATIONS_PER_WORKSPACE_DAY: z.coerce.number().int().min(0).max(100_000).optional(),
    /** Emails the whole deployment sends a day (UTC), below the mail provider's plan. Unset or 0: no ceiling. */
    MAIL_DAILY_LIMIT: z.coerce.number().int().min(0).max(10_000_000).optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    /** Sign in with Microsoft (auth/lib/microsoft-sign-in.ts): an app registration in Microsoft Entra. */
    MICROSOFT_CLIENT_ID: z.string().optional(),
    MICROSOFT_CLIENT_SECRET: z.string().optional(),
    /**
     * Who may sign in with Microsoft: `common` (the default: work, school and personal accounts),
     * `organizations` (work and school only), `consumers` (personal only), or one tenant's id or domain.
     */
    MICROSOFT_TENANT_ID: z
      .string()
      .regex(/^[A-Za-z0-9.-]{1,253}$/, 'MICROSOFT_TENANT_ID is common, organizations, consumers, or a tenant id or domain')
      .optional(),
    /**
     * What talks to GitHub for Otterflo (contracts/github.md, "Providers"): `auto` (the default),
     * `direct` when this server has a GitHub App of its own (GITHUB_APP_ID), else `cloud`;
     * `direct`, this server's own GitHub App; `cloud`, Otterflo's App through Otterflo Cloud (on
     * while the server is linked with `github` on); `fake`, in memory, for tests and development
     * (never in production).
     */
    GITHUB_PROVIDER: z.enum(['auto', 'direct', 'cloud', 'fake']).default('auto'),
    /** Development: a JSON file the `fake` provider starts with (contracts/github.md, "Providers"). */
    GITHUB_FAKE_SEED: z.string().optional(),
    /**
     * The GitHub App (contracts/github.md, "The direct provider"): on when its id, the file with its
     * private key and its webhook secret are set. The key is read from the file at start, never logged.
     */
    GITHUB_APP_ID: z.string().regex(/^[0-9]{1,20}$/, 'the App id is a number').optional(),
    GITHUB_APP_PRIVATE_KEY_PATH: z.string().optional(),
    GITHUB_WEBHOOK_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
    /** The App's name in its URL, for the install link. */
    GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'lowercase letters, digits and dashes').optional(),
    /** The App's OAuth client: proves who installed it. Required in production when GitHub is on. */
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_API_URL: httpUrl.default('https://api.github.com'),
    /** Install pages, and git remotes `<GITHUB_URL>/<owner>/<name>.git`. */
    GITHUB_URL: httpUrl.default('https://github.com'),
    /** The runner's git proxy as sandboxes reach it. A runner's own GIT_PROXY_URL wins. */
    GIT_PROXY_URL: httpUrl.default('http://models.otterflo.internal:4311'),
    /**
     * The deployment's git proxy at its public address (contracts/run-locations.md, "Repos on a
     * server"): how servers' runs check repos out. Unset, servers' runs get no repos.
     */
    GIT_PROXY_PUBLIC_URL: httpUrl.optional(),
    /** The email address on agents' commits. */
    GIT_COMMIT_EMAIL: z.email().default('agents@otterflo.invalid'),
    /**
     * Otterflo Cloud (contracts/cloud-services.md, "Settings"): `live`, its services at
     * OTTERFLO_CLOUD_URL once a server admin links the server; `fake`, in memory, for tests and
     * development (never in production); `off`, never talks to the cloud.
     */
    OTTERFLO_CLOUD: z.enum(['live', 'fake', 'off']).default('live'),
    OTTERFLO_CLOUD_URL: httpUrl.default('https://cloud.otterflo.com'),
    /** The link page and the account's pages. */
    OTTERFLO_CLOUD_WEB_URL: httpUrl.default('https://app.otterflo.com'),
    /** A key from the environment links the server (infrastructure as code). Never stored, returned or logged. */
    OTTERFLO_CLOUD_KEY: z.string().regex(/^ofck_(live|test)_[A-Za-z0-9_]{4,120}$/, 'must be an Otterflo Cloud key (ofck_live_…)').optional(),
    /** Hosted Otterflo only: its service token (mode `hosted`). Never stored, returned or logged. */
    OTTERFLO_CLOUD_SERVICE_TOKEN: z.string().min(16, 'must be at least 16 characters').optional(),
    /** Development: a JSON file the fake cloud starts with (providers, APIs, accounts). */
    OTTERFLO_CLOUD_FAKE_SEED: z.string().optional(),
    /**
     * The web service agents' web_search and web_fetch go through (contracts/web-tools.md, "Which
     * web service"): a service of this server's own, at WEB_SERVICE_URL with WEB_SERVICE_TOKEN, both
     * or neither. Unset: Otterflo Cloud's, on hosted Otterflo and on a server linked with `models`
     * on; else the tools aren't listed. The token is never stored, returned or logged.
     */
    WEB_SERVICE_URL: httpUrl.optional(),
    WEB_SERVICE_TOKEN: z.string().min(16, 'must be at least 16 characters').optional(),
    /**
     * What the web tools cost in the budgets, in cents, at cost (contracts/web-tools.md, "Spend"):
     * web_search per 10 results, blocks rounded up from the call's limit; web_fetch per page.
     */
    WEB_SEARCH_PRICE_CENTS: z.coerce.number().min(0).max(100).default(0.2),
    WEB_FETCH_PRICE_CENTS: z.coerce.number().min(0).max(100).default(0.2),
    /** Who manages the server's link: verified emails, comma-separated. Unset: the owners of the oldest workspace. */
    SERVER_ADMIN_EMAILS: list,
    /**
     * Who may sign up (contracts/product-api.md, "Sign-ups"): `open` (the default), anyone;
     * `invite`, only addresses on the allowlist (SIGNUP_ALLOWED_EMAILS, SIGNUP_ALLOWED_DOMAINS, the
     * list server admins keep, server admins themselves) and people with a pending workspace
     * invitation. People who have an account always sign in.
     */
    SIGNUP_MODE: z.enum(['open', 'invite']).default('open'),
    SIGNUP_ALLOWED_EMAILS: list,
    /** Whole domains, such as `acme.example`: every address at them may sign up. */
    SIGNUP_ALLOWED_DOMAINS: list,
    /** Where a refused person can join a waitlist, shown on the invite-only page. */
    SIGNUP_WAITLIST_URL: httpUrl.optional(),
    /**
     * Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): with both keys, a code
     * by email and a password sign-up need a token the widget made. Unset: off. The site key is
     * public (the web app reads it from the capabilities); the secret stays here.
     */
    TURNSTILE_SITE_KEY: z.string().trim().min(1).optional(),
    TURNSTILE_SECRET_KEY: z.string().trim().min(1).optional(),
    /** Where tokens are checked: Cloudflare's siteverify. Tests point it at a fake. */
    TURNSTILE_VERIFY_URL: httpUrl.default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
    /**
     * Error tracking (contracts/product-api.md, "Error tracking"): a PostHog project's token turns
     * on reports of the API's unhandled errors, of handled failures that hide their cause (GitHub's
     * refusals) and of the web app's errors, with ids and route patterns only. Unset: off, no client
     * and no calls anywhere, as on a self-hosted server by default. The token is public by PostHog's
     * design (it can only send events) but stays on the server: the web app's reports come here.
     */
    POSTHOG_PROJECT_TOKEN: z.string().trim().min(1).optional(),
    /** Where reports go: PostHog's US cloud unless set (`https://eu.i.posthog.com`, or a PostHog of your own). */
    POSTHOG_HOST: httpUrl.default('https://us.i.posthog.com'),
    /** The release this server runs, on each error report. The deploy sets it; unset, Otterflo's wire release. */
    OTTERFLO_VERSION: z.string().trim().regex(/^[A-Za-z0-9._+-]{1,64}$/, 'must be a release name such as 0.27.0').optional(),
    /** IMAP mailboxes: `direct` (Otterflo's own client), `cloud` (the connect service, hosted), `fake` (tests, development) or `off`. */
    IMAP_PLUGIN: z.enum(['direct', 'cloud', 'fake', 'off']).default('direct'),
    /** Mail hosts on private networks; set it to false on a server many workspaces share. */
    ALLOW_PRIVATE_MAIL_HOSTS: flag(true),
    /**
     * Custom plugins (remote MCP servers) on private networks, and on plain http. Off by default: a
     * server must be on the public internet, over https. Turn it on for a server of your own network.
     */
    ALLOW_PRIVATE_MCP_SERVERS: flag(false),
  })
  .refine((env) => env.NODE_ENV !== 'production' || (env.OTTERFLO_CLOUD !== 'fake' && env.IMAP_PLUGIN !== 'fake'), {
    message: 'the fake Otterflo Cloud and the fake mail client are for tests and development only',
    path: ['OTTERFLO_CLOUD'],
  })
  .refine((env) => !env.DATABASE_IAM_AUTH || !!(env.DATABASE_IAM_REGION ?? env.AWS_REGION ?? env.AWS_DEFAULT_REGION), {
    message: 'IAM database auth needs a region: DATABASE_IAM_REGION, or AWS_REGION',
    path: ['DATABASE_IAM_REGION'],
  })
  .refine((env) => !env.ENCRYPTION_KEYS.some((spec) => 'kms' in spec) || !!(env.AWS_REGION ?? env.AWS_DEFAULT_REGION), {
    message: "ENCRYPTION_KEYS' kms: entries need AWS_REGION (or AWS_DEFAULT_REGION) to reach KMS",
    path: ['ENCRYPTION_KEYS'],
  })
  .refine((env) => !env.OTTERFLO_CLOUD_SERVICE_TOKEN || env.SERVER_ADMIN_EMAILS.length > 0, {
    message: 'hosted Otterflo (OTTERFLO_CLOUD_SERVICE_TOKEN) needs SERVER_ADMIN_EMAILS: its server admins are never the oldest workspace\'s owners',
    path: ['SERVER_ADMIN_EMAILS'],
  })
  .refine((env) => !env.TURNSTILE_SITE_KEY === !env.TURNSTILE_SECRET_KEY, {
    message: 'Turnstile needs both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither',
    path: ['TURNSTILE_SECRET_KEY'],
  })
  .refine((env) => !env.WEB_SERVICE_URL === !env.WEB_SERVICE_TOKEN, {
    message: 'Set WEB_SERVICE_URL and WEB_SERVICE_TOKEN together, or neither',
    path: ['WEB_SERVICE_URL'],
  })
  .refine((env) => !(env.OTTERFLO_CLOUD_KEY && env.OTTERFLO_CLOUD_SERVICE_TOKEN), {
    message: 'Set OTTERFLO_CLOUD_KEY (a self-hosted server) or OTTERFLO_CLOUD_SERVICE_TOKEN (hosted Otterflo), not both',
    path: ['OTTERFLO_CLOUD_KEY'],
  })
  .refine((env) => !!env.GITHUB_CLIENT_ID === !!env.GITHUB_CLIENT_SECRET, {
    message: 'Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither',
    path: ['GITHUB_CLIENT_SECRET'],
  })
  .refine((env) => (env.GITHUB_PROVIDER !== 'direct' && env.GITHUB_PROVIDER !== 'auto') || new Set([!!env.GITHUB_APP_ID, !!env.GITHUB_APP_PRIVATE_KEY_PATH, !!env.GITHUB_WEBHOOK_SECRET]).size === 1, {
    message: 'Set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH and GITHUB_WEBHOOK_SECRET together, or none of them',
    path: ['GITHUB_APP_ID'],
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.GITHUB_PROVIDER !== 'fake', {
    message: 'the fake GitHub provider is for tests and development only',
    path: ['GITHUB_PROVIDER'],
  })
  .refine((env) => env.NODE_ENV !== 'production' || !env.GITHUB_APP_ID || !!env.GITHUB_CLIENT_ID, {
    message: "in production, the GitHub App needs its OAuth client (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET), to prove who installs it",
    path: ['GITHUB_CLIENT_ID'],
  })
  .refine((env) => !!env.GOOGLE_CLIENT_ID === !!env.GOOGLE_CLIENT_SECRET, {
    message: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    path: ['GOOGLE_CLIENT_SECRET'],
  })
  .refine((env) => !!env.MICROSOFT_CLIENT_ID === !!env.MICROSOFT_CLIENT_SECRET, {
    message: 'Set both MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET, or neither',
    path: ['MICROSOFT_CLIENT_SECRET'],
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
  })
  .refine((env) => !env.INCLUDED_IMAGE_MODELS.length || env.INCLUDED_MODELS_PROVIDER === 'google', {
    message: "INCLUDED_IMAGE_MODELS are made with the included models' Google key: set INCLUDED_MODELS_PROVIDER=google",
    path: ['INCLUDED_IMAGE_MODELS'],
  })
  .refine((env) => env.INCLUDED_IMAGE_MODELS.every((id) => IMAGE_MODELS.some((model) => model.provider === 'google' && model.id === id)), {
    message: `INCLUDED_IMAGE_MODELS takes ${IMAGE_MODELS.map((model) => model.id).join(', ')}`,
    path: ['INCLUDED_IMAGE_MODELS'],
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
    throw new Error(`Invalid environment (see .env.example at the repository root):\n${problems.join('\n')}`);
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
