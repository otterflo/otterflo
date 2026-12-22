// A custom plugin's own facts (contracts: custom plugins): its name, its address, how it signs in
// and who uses it. Framework-free.
import { invalid } from '../../common/lib/errors.js';
import { addressProblem } from './guarded-fetch.js';

export const SERVER_AUTHS = ['none', 'key', 'oauth'] as const;
export type ServerAuth = (typeof SERVER_AUTHS)[number];

export const SERVER_SHARINGS = ['shared', 'each_person', 'only_me'] as const;
export type ServerSharing = (typeof SERVER_SHARINGS)[number];

export const SERVER_STATUSES = ['pending_approval', 'active', 'declined'] as const;
export type ServerStatus = (typeof SERVER_STATUSES)[number];

export const CONNECTION_STATUSES = ['connected', 'needs_reconnect'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const DEFAULT_KEY_HEADER = 'Authorization';
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/** Headers a key may not go in: the ones HTTP and MCP's transport own. */
const RESERVED_HEADERS = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'mcp-session-id', 'mcp-protocol-version', 'cookie', 'origin']);

/** A name as typed: one line, trimmed, 1 to 60 characters. */
export function parseServerName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw invalid('Give the plugin a name.', { field: 'name' });
  if ([...name].length > 60) throw invalid('A name is at most 60 characters.', { field: 'name' });
  return name;
}

/** An address as typed: trimmed, its form checked (guarded-fetch.ts), without a fragment. */
export function parseServerUrl(raw: unknown, allowPrivate: boolean): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw invalid('Give the server’s address.', { field: 'url' });
  if (text.length > 2000) throw invalid('That address is too long.', { field: 'url' });
  const problem = addressProblem(text, allowPrivate);
  if (problem) throw invalid(problem.message, { field: 'url', reason: problem.kind });
  const url = new URL(text);
  url.hash = '';
  return url.href;
}

/** The header a key goes in: `Authorization` (as `Bearer <key>`) unless the server wants another. */
export function parseKeyHeader(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_KEY_HEADER;
  if (typeof raw !== 'string' || !HEADER_NAME.test(raw.trim())) throw invalid('A header name is letters, digits and dashes.', { field: 'keyHeader' });
  if (RESERVED_HEADERS.has(raw.trim().toLowerCase())) throw invalid(`A key can’t go in ${raw.trim()}.`, { field: 'keyHeader' });
  return raw.trim();
}

/** A pasted key: one line, at most 4 KB. */
export function parseKey(raw: unknown): string {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) throw invalid('Paste the key.', { field: 'key' });
  if (key.length > 4096 || /[\r\n]/.test(key)) throw invalid('That isn’t a key: one line, at most 4 KB.', { field: 'key' });
  return key;
}

/** The headers a key is sent in: `Authorization: Bearer <key>` unless it already names its scheme. */
export function keyHeaders(header: string, key: string): Record<string, string> {
  if (header.toLowerCase() === 'authorization' && !/^[A-Za-z][A-Za-z0-9._-]*\s+\S/.test(key)) return { Authorization: `Bearer ${key}` };
  return { [header]: key };
}

/** Case-insensitive key for a name, as the unique index compares them. */
export const serverNameKey = (name: string): string => name.toLowerCase();

/** A server row as the services read it. */
export interface ServerRow {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  auth: ServerAuth;
  key_header: string | null;
  sharing: ServerSharing;
  owner_user_id: string | null;
  owner_name: string | null;
  status: ServerStatus;
  oauth: import('./oauth.js').OAuthSetup | null;
  oauth_client_secret_sealed: string | null;
  created_by: string | null;
  created_by_name: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  tools_refreshed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** A connection row as the services read it. */
export interface ConnectionRow {
  id: string;
  server_id: string;
  owner_kind: 'workspace' | 'person';
  user_id: string | null;
  user_name: string | null;
  credentials_sealed: string;
  expires_at: Date | null;
  status: ConnectionStatus;
  status_message: string | null;
  handle: string | null;
  tools: string[];
  tools_refreshed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Who a connection of a server belongs to: the workspace's one when it is shared, else each person's. */
export const connectionOwner = (sharing: ServerSharing): 'workspace' | 'person' => (sharing === 'shared' ? 'workspace' : 'person');
