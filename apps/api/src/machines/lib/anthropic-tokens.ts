// Token-shaped text at Otterflo's doors (contracts/agent-runs.md, "A person's cloud machine",
// "Hardening"): text shaped like an Anthropic credential (`sk-ant-` and what follows it) never
// leaves a person's cloud machine through Otterflo. The runner masks it in the run's events, keeps
// it out of save-back and refuses pushes holding it; the API refuses MCP writes, posts and plugin
// calls holding it, and keeps none in the MCP results it stores. The same rule as the runner's
// (`apps/runner/src/machines.rs`, `holds_token`).

export const TOKEN_PREFIX = 'sk-ant-';
export const TOKEN_MASK = '[Anthropic credential]';
/** What an agent's write, post or plugin call holding such text gets back, as a tool error. */
export const TOKEN_REFUSED = 'It holds text shaped like an Anthropic credential, which never leaves your cloud machine. Take it out, then try again.';

const TOKEN = /sk-ant-[A-Za-z0-9_-]+/g;

/** Whether `text` holds token-shaped text. */
export function holdsAnthropicToken(text: string): boolean {
  TOKEN.lastIndex = 0;
  return TOKEN.test(text);
}

/** `text` with every token-shaped run replaced. */
export function maskAnthropicTokens(text: string): string {
  return text.includes(TOKEN_PREFIX) ? text.replace(TOKEN, TOKEN_MASK) : text;
}

/** Whether any string in a JSON value (an MCP call's arguments) holds token-shaped text. */
export function valueHoldsAnthropicToken(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return holdsAnthropicToken(value);
  if (depth > 32 || value === null || typeof value !== 'object') return false;
  const items = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  return items.some((item) => valueHoldsAnthropicToken(item, depth + 1));
}

/** A JSON value (an MCP result Otterflo keeps) with token-shaped text masked in every string. */
export function maskAnthropicTokensIn<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return maskAnthropicTokens(value) as T;
  if (depth > 32 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => maskAnthropicTokensIn(item, depth + 1)) as T;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskAnthropicTokensIn(item, depth + 1)])) as T;
}

/** Whether a run works on a person's cloud machine (`sandbox: { kind: "machine", machineId }`). */
export function onMachine(run: { sandbox?: unknown } | null | undefined): boolean {
  const sandbox = run?.sandbox as { kind?: unknown } | null | undefined;
  return sandbox?.kind === 'machine';
}

/** The machine a run's sandbox names, or null. */
export function machineIdOf(sandbox: unknown): string | null {
  const named = sandbox as { kind?: unknown; machineId?: unknown } | null | undefined;
  return named?.kind === 'machine' && typeof named.machineId === 'string' ? named.machineId : null;
}

/**
 * The MCP answer for a machine run's `tools/call` whose arguments hold token-shaped text: a tool
 * error, so the agent can take it out. Null for any other request, and for every other run. A
 * batch holding one is refused whole.
 */
export function machineTokenRefusal(run: { sandbox?: unknown } | null | undefined, body: unknown): Record<string, unknown> | null {
  if (!onMachine(run)) return null;
  const calls = (Array.isArray(body) ? body : [body]) as Array<{ method?: unknown; id?: unknown; params?: { arguments?: unknown } } | null>;
  const holding = calls.filter((message) => message?.method === 'tools/call' && valueHoldsAnthropicToken(message.params?.arguments));
  if (!holding.length) return null;
  if (Array.isArray(body)) return { jsonrpc: '2.0', error: { code: -32600, message: TOKEN_REFUSED }, id: null };
  return { jsonrpc: '2.0', id: holding[0]!.id ?? null, result: { content: [{ type: 'text', text: TOKEN_REFUSED }], isError: true } };
}
