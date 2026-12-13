// Token-shaped text at Otterflo's doors (contracts/agent-runs.md, "A person's cloud machine",
// "Hardening"): text shaped like an Anthropic credential (`sk-ant-` and what follows it) never
// leaves a person's cloud machine through Otterflo. The runner masks it in the run's events and
// refuses pushes adding it; its save-back is stricter still, and refuses files holding the prefix
// at all (apps/runner/src/machines.rs, `refuse_token_files`). The API refuses MCP writes, posts and
// plugin calls holding it, here. What counts as token-shaped, in a string, a key or a file sent as
// base64, and how deep a call is looked into, is @otterflo/policy's (packages/policy), which the
// runner's crates/otterflo-policy matches case for case.
import { anthropicTokenFinding, MAX_TOKEN_DEPTH } from '@otterflo/policy';

/** What an agent's write, post or plugin call holding such text gets back, as a tool error. */
export const TOKEN_REFUSED = 'It holds text shaped like an Anthropic credential, which never leaves your cloud machine. Take it out, then try again.';
/** What one nested too deeply to look through gets back: it is never passed unchecked. */
export const TOKEN_TOO_DEEP = `Its arguments are nested more than ${MAX_TOKEN_DEPTH} levels deep, too deep for Otterflo to check them for text shaped like an Anthropic credential, so they never leave your cloud machine. Send them less deeply nested, then try again.`;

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
 * The MCP answer for a machine run's `tools/call` whose arguments hold token-shaped text, or nest
 * too deeply to be checked: a tool error, so the agent can change them. Null for any other request,
 * and for every other run. A batch holding one is refused whole.
 */
export function machineTokenRefusal(run: { sandbox?: unknown } | null | undefined, body: unknown): Record<string, unknown> | null {
  if (!onMachine(run)) return null;
  const calls = (Array.isArray(body) ? body : [body]) as Array<{ method?: unknown; id?: unknown; params?: { arguments?: unknown } } | null>;
  const found = calls.flatMap((message) => {
    const finding = message?.method === 'tools/call' ? anthropicTokenFinding(message.params?.arguments) : null;
    return finding ? [{ message: message!, finding }] : [];
  });
  if (!found.length) return null;
  const words = found.some(({ finding }) => finding === 'token') ? TOKEN_REFUSED : TOKEN_TOO_DEEP;
  if (Array.isArray(body)) return { jsonrpc: '2.0', error: { code: -32600, message: words }, id: null };
  return { jsonrpc: '2.0', id: found[0]!.message.id ?? null, result: { content: [{ type: 'text', text: words }], isError: true } };
}
