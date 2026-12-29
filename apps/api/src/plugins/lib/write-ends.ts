// How the calls of a write ended (contracts/plugins.md, "Actions"). A provider can answer a write
// without having done it (`found: false`: an address refused, a page that is gone), a custom
// plugin's tool can answer an error, and a slow call goes on after its agent stopped waiting. So an
// action says it was done only when it was, and why with a code of ours, never with words from
// outside. When no answer came at all: lost-answers.ts. Framework-free.

export interface WriteEnd {
  /** `unknown`: a call of it still goes. */
  did: 'all' | 'some' | 'none' | 'unknown';
  code: string | null;
}

/** What a code looks like: small words joined by underscores. Anything else is somebody's text. */
const CODE = /^[a-z]+(?:_[a-z]+)*$/;
const codeOf = (reason: unknown): string => (typeof reason === 'string' && reason.length <= 60 && CODE.test(reason) ? reason : 'not_done');

type Json = Record<string, unknown>;

/** How one call ended, from its result as the agent gets it. */
export function endOf(result: Json): WriteEnd {
  if (result.status === 'running') return { did: 'unknown', code: null };
  const output = (result.output ?? {}) as Json;
  if (output.isError === true) return { did: 'none', code: 'tool_error' };
  if (output.found === false) return { did: 'none', code: codeOf(output.reason) };
  // An email that went to some of its addresses.
  const data = (output.data ?? {}) as Json;
  if (data.sent === true && Array.isArray(data.rejected) && data.rejected.length) return { did: 'some', code: 'recipients_rejected' };
  return { did: 'all', code: null };
}

/** How they ended together; `failure` is what stopped the ones that never ran. */
export function endOfWrite(ends: readonly WriteEnd[], failure: string | null): WriteEnd {
  if (ends.some((end) => end.did === 'unknown')) return { did: 'unknown', code: null };
  const code = failure ?? ends.find((end) => end.code)?.code ?? null;
  if (!code) return { did: 'all', code: null };
  if (!ends.some((end) => end.did === 'all' || end.did === 'some')) return { did: 'none', code };
  // `tool_error` alone is kept with actions of which nothing was done.
  return { did: 'some', code: code === 'tool_error' ? 'tool_error_partly' : code };
}
