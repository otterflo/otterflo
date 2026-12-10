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

/** A character a token goes on with: what `TOKEN` takes after the prefix, as bytes. */
const isTokenByte = (byte: number) =>
  (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x30 && byte <= 0x39) || byte === 0x5f || byte === 0x2d;

/**
 * Whether bytes (a file sent as base64) hold token-shaped text: the prefix followed by a token
 * character, as the runner's `holds_token` reads a file's bytes.
 */
export function bytesHoldAnthropicToken(bytes: Uint8Array): boolean {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = buffer.indexOf(TOKEN_PREFIX, 0, 'latin1'); at !== -1; at = buffer.indexOf(TOKEN_PREFIX, at + 1, 'latin1')) {
    const next = buffer[at + TOKEN_PREFIX.length];
    if (next !== undefined && isTokenByte(next)) return true;
  }
  return false;
}

/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"): read as its bytes, never as its letters. */
const BASE64_KEY = 'contentBase64';

/**
 * Whether any string in a JSON value (an MCP call's arguments) holds token-shaped text, a file
 * sent as base64 read as its bytes.
 */
export function valueHoldsAnthropicToken(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return holdsAnthropicToken(value);
  if (depth > 32 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => valueHoldsAnthropicToken(item, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(([key, item]) =>
    key === BASE64_KEY && typeof item === 'string' ? bytesHoldAnthropicToken(Buffer.from(item, 'base64')) : valueHoldsAnthropicToken(item, depth + 1),
  );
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
