// Talking to a custom plugin's MCP server (Streamable HTTP) with the MCP SDK's client, through the
// guarded fetch: connect, list its tools, call one. Each use opens a session and closes it, so no
// connection outlives a request. A 401 or 403 from the server is told apart from a server that
// can't be reached, so the caller can offer a sign-in or a reconnect; and a tool that was called
// and never answered from both, because it may have done its work. Framework-free.
import { Client, type CallToolResult, ProtocolError, SdkHttpError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { neverConnected } from '../../common/lib/never-connected.js';
import { AddressRefusedError, type FetchLike } from './guarded-fetch.js';
import { type ListedTool, listedTools } from './tools.js';

/** `unanswered`: a tool was called and no answer came back, so nobody can tell whether it was done. */
export type RemoteErrorKind = 'unauthorized' | 'forbidden' | 'refused_address' | 'unreachable' | 'protocol' | 'unanswered';

export class RemoteError extends Error {
  constructor(
    readonly kind: RemoteErrorKind,
    message: string,
    /** For `unauthorized`: the server's `WWW-Authenticate` challenge, for its sign-in's discovery. */
    readonly challenge: Response | null = null,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

export interface RemoteTarget {
  url: string;
  /** Headers on every request: a key, or `Authorization: Bearer <access token>`. */
  headers: Record<string, string>;
  fetch: FetchLike;
  /** Per request to the server. */
  timeoutMs?: number;
}

export interface Listing {
  /** What the server calls itself, for a name to start with. */
  serverName: string | null;
  tools: ListedTool[];
}

const CLIENT_INFO = { name: 'otterflo', version: '1.0.0' };
const MAX_PAGES = 10;
const DEFAULT_TIMEOUT_MS = 30_000;

/** A fetch that keeps the last 401 or 403 the server answered, so a failed connect can say why. */
function watching(fetch: FetchLike): { fetch: FetchLike; refusal: () => Response | null } {
  let refusal: Response | null = null;
  return {
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (response.status === 401 || response.status === 403) refusal = response.clone();
      return response;
    },
    refusal: () => refusal,
  };
}

function remoteErrorOf(error: unknown, refusal: Response | null, host: string): RemoteError {
  if (error instanceof RemoteError) return error;
  if (error instanceof AddressRefusedError) return new RemoteError(error.kind === 'not_found' ? 'unreachable' : 'refused_address', error.message);
  if (refusal?.status === 401) return new RemoteError('unauthorized', `${host} asks for a sign-in.`, refusal);
  if (refusal?.status === 403) return new RemoteError('forbidden', `${host} refused the sign-in it was given.`);
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket hang up|took too long|certificate/i.test(message)) {
    return new RemoteError('unreachable', `${host} couldn’t be reached.`);
  }
  return new RemoteError('protocol', `${host} didn’t answer as an MCP server does (${message.slice(0, 200)}).`);
}

/** Whether a tool's call surely didn't run: it never reached the server, or the server turned the request away. */
function neverRan(error: unknown): boolean {
  if (error instanceof SdkHttpError) return error.status >= 400 && error.status < 500 && error.status !== 408;
  return error instanceof AddressRefusedError || neverConnected(error);
}

/** Opens a session, runs `work`, and closes the session whatever happens. */
async function withSession<T>(target: RemoteTarget, work: (client: Client) => Promise<T>): Promise<T> {
  const host = new URL(target.url).host;
  const watched = watching(target.fetch);
  const client = new Client(CLIENT_INFO, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(target.url), {
    fetch: watched.fetch,
    requestInit: { headers: target.headers },
    redirectPolicy: 'same-origin',
  });
  try {
    await client.connect(transport, { timeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS });
    return await work(client);
  } catch (error) {
    throw remoteErrorOf(error, watched.refusal(), host);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Connects and lists every tool (following pages, up to MAX_PAGES). */
export async function listRemoteTools(target: RemoteTarget): Promise<Listing> {
  return withSession(target, async (client) => {
    const raw: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await client.listTools(cursor ? { cursor } : undefined, { timeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS });
      raw.push(...(result.tools ?? []));
      cursor = result.nextCursor ?? undefined;
      if (!cursor) break;
    }
    const info = client.getServerVersion();
    const serverName = (info && typeof (info as { title?: unknown }).title === 'string' ? (info as { title: string }).title : info?.name) ?? null;
    return { serverName: serverName?.trim() || null, tools: listedTools(raw) };
  });
}

/** Calls one tool and answers its result, an error result included. */
export async function callRemoteTool(target: RemoteTarget, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult> {
  return withSession(target, async (client) => {
    try {
      return (await client.callTool({ name, arguments: args }, { signal, timeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS })) as CallToolResult;
    } catch (error) {
      // The server answered with an error (an unknown tool, input it refused): its words, as a tool error.
      if (error instanceof ProtocolError) return { isError: true, content: [{ type: 'text', text: error.message.slice(0, 2000) }] } as CallToolResult;
      if (neverRan(error)) throw error;
      // Not a refused sign-in either, whatever the session's other requests met: that would call the tool again.
      throw new RemoteError('unanswered', `${new URL(target.url).host} was asked, but no answer came back.`);
    }
  });
}
