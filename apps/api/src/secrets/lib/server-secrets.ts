// Secrets on a server (contracts/run-locations.md, "Secrets on a server"): which of a run's secrets
// may go to the remote runner that runs it, and masking what that runner sends back. Framework-free.

export const SECRETS_ON_SERVERS = ['team', 'all', 'none'] as const;
export type SecretsOnServers = (typeof SECRETS_ON_SERVERS)[number];
export const DEFAULT_SECRETS_ON_SERVERS: SecretsOnServers = 'team';

/** A model or plan credential: never in a plan run, as on a cloud machine. */
export const PLAN_CREDENTIAL_NAMES: ReadonlySet<string> = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
]);

/** The remote runner a run went to: a person's own server, or a team's. */
export interface RunServer {
  personal: boolean;
  /** A run on a person's own plan (Claude Code or Codex signed in on the server). */
  plan: boolean;
}

/** Why a secret may not go to a server, in the words the agent's instruction gives; null when it may. */
export function serverRefusal(name: string, server: RunServer, setting: SecretsOnServers, workspaceName: string): string | null {
  if (setting === 'none') return `${workspaceName} doesn't send secrets to servers`;
  if (server.personal && setting !== 'all') return `${workspaceName} doesn't send secrets to personal servers`;
  if (server.plan && PLAN_CREDENTIAL_NAMES.has(name)) return 'a model or plan credential never goes to a plan run';
  return null;
}

const SECRET_MIN = 8;

/**
 * Every string in `value` (and every key) with each secret's value, and its JSON-escaped form when
 * that differs, replaced by `[secret: NAME]`, longest values first. The API's second masking of a
 * remote runner's events: the runner masks them too, but isn't trusted to.
 */
export function maskSecrets<T>(value: T, secrets: ReadonlyArray<{ name: string; value: string }>): T {
  const pairs: Array<[string, string]> = [];
  for (const secret of secrets) {
    if (secret.value.length < SECRET_MIN) continue;
    pairs.push([secret.value, `[secret: ${secret.name}]`]);
    const escaped = JSON.stringify(secret.value).slice(1, -1);
    if (escaped !== secret.value) pairs.push([escaped, `[secret: ${secret.name}]`]);
  }
  if (!pairs.length) return value;
  pairs.sort((a, b) => b[0].length - a[0].length);
  const text = (input: string) => pairs.reduce((out, [secret, mask]) => (out.includes(secret) ? out.split(secret).join(mask) : out), input);
  const walk = (input: unknown): unknown => {
    if (typeof input === 'string') return text(input);
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input as Record<string, unknown>).map(([key, item]) => [text(key), walk(item)]));
    return input;
  };
  return walk(value) as T;
}
