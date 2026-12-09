/*
 * Sharing a private item with people (contracts/person-shares.md): one item of the owner's My
 * files and one member, to view or to edit. The rules that need no database: levels, names on a
 * clash, the limits and the words. Framework-free.
 */
import type { ItemGrant, StorageAction } from '../../tokens/lib/access-token.js';

export const SHARE_LEVELS = ['view', 'edit'] as const;
export type ShareLevel = (typeof SHARE_LEVELS)[number];

/** The top folder that holds what others shared with a person, for them, their clients and their agents. */
export const SHARED_WITH_YOU = 'Shared with you';

/** At most this many people per item, and shares per owner (contracts/person-shares.md, "Shares"). */
export const MAX_PEOPLE_PER_ITEM = 50;
export const MAX_SHARES_PER_OWNER = 500;

/** What a level lets the person's storage token do with the item. */
export function actionsFor(level: ShareLevel): StorageAction[] {
  return level === 'edit' ? ['list', 'read', 'write'] : ['list', 'read'];
}

/** The higher of two levels. */
export const higherLevel = (a: ShareLevel, b: ShareLevel): ShareLevel => (a === 'edit' || b === 'edit' ? 'edit' : 'view');

/** A share as naming needs it. */
export interface NamedShare {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  sharerName: string;
  createdAt: Date;
}

/**
 * Names compare as the storage service compares them in a folder (apps/storage/src/names.rs,
 * `name_key`): NFC, upper-cased then lower-cased, so "Straße.md" and "STRASSE.md" clash here as
 * they do there, and a later one gets its own name instead of being dropped from the token.
 */
const nameKey = (name: string): string => name.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');

/** A name's limit in the storage service, in UTF-8 bytes. */
const MAX_NAME_BYTES = 255;
/** An extension longer than this is part of the name: the clash suffix always fits before it. */
const MAX_EXTENSION_BYTES = 32;
/** A sharer's name in a clash suffix, at most this many bytes. */
const MAX_SHARER_BYTES = 64;
/** Numbered clash names tried before the share's own id decides (a person has far fewer shares). */
const MAX_CLASH_NUMBER = 10_000;

/** "Offsite plan.md" → ["Offsite plan", ".md"]; a folder, a name starting with a dot, or a long "extension" has none. */
function splitExtension(name: string, kind: 'file' | 'folder'): [string, string] {
  if (kind === 'folder') return [name, ''];
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || Buffer.byteLength(name.slice(dot)) > MAX_EXTENSION_BYTES) return [name, ''];
  return [name.slice(0, dot), name.slice(dot)];
}

/** A lone surrogate (half an emoji), which JSON writes as an escape no strict reader takes. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, '\uFFFD');

/**
 * `text` cut to at most `bytes` UTF-8 bytes, by whole code points: never half an emoji, so the
 * token's JSON never holds a lone surrogate (the storage service would refuse the whole token).
 */
function cutToBytes(text: string, bytes: number): string {
  let out = '';
  let used = 0;
  for (const char of wellFormed(text)) {
    const size = Buffer.byteLength(char);
    if (used + size > bytes) break;
    out += char;
    used += size;
  }
  return out;
}

/** A name as one path segment: no slashes or control characters (C0 and C1, as the storage service checks), never empty, at most 255 bytes. */
function asSegment(name: string, limit = MAX_NAME_BYTES): string {
  // eslint-disable-next-line no-control-regex
  const clean = wellFormed(name).replace(/[\u0000-\u001f\u007f-\u009f/\\]+/g, ' ').trim();
  const safe = clean && clean !== '.' && clean !== '..' ? clean : 'Shared item';
  const cut = cutToBytes(safe, limit).trim();
  return cut && cut !== '.' && cut !== '..' ? cut : 'Shared item';
}

/**
 * `base` with a clash suffix and the extension: the suffix and extension are kept whole and the
 * base gives way, so every number makes a different name and the search for a free one ends.
 */
function withSuffix(base: string, suffix: string, extension: string): string {
  const room = MAX_NAME_BYTES - Buffer.byteLength(suffix) - Buffer.byteLength(extension);
  return asSegment(`${cutToBytes(base, Math.max(room, 0)).trimEnd()}${suffix}${extension}`);
}

/**
 * Each share's name for its person (`as`), unique among theirs without case (the founder's rule,
 * 2026-12-08): its own name, kept by the oldest share of that name; a later one gets its sharer's
 * name before the extension, "Offsite plan (Sam Taylor).md"; a clash after that adds a number,
 * "Offsite plan (Sam Taylor 2).md".
 */
export function shareNames(shares: readonly NamedShare[]): Map<string, string> {
  const oldestFirst = [...shares].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const share of oldestFirst) {
    const name = asSegment(share.name);
    let chosen = name;
    if (taken.has(nameKey(chosen))) {
      const [base, extension] = splitExtension(name, share.kind);
      const sharer = asSegment(share.sharerName.trim() || 'Someone', MAX_SHARER_BYTES);
      chosen = withSuffix(base, ` (${sharer})`, extension);
      for (let n = 2; taken.has(nameKey(chosen)); n++) {
        chosen = n <= MAX_CLASH_NUMBER ? withSuffix(base, ` (${sharer} ${n})`, extension) : withSuffix(base, ` (${sharer} ${share.id})`, extension);
        if (n > MAX_CLASH_NUMBER) break;
      }
    }
    taken.add(nameKey(chosen));
    names.set(share.id, chosen);
  }
  return names;
}

/** A share as a token needs it. */
export interface GrantableShare extends NamedShare {
  nodeId: string;
  rootId: string;
  level: ShareLevel;
}

/**
 * The `items` claim for these shares (contracts/access-token.md, "Items"): the newest `limit`
 * shares, each named as `shareNames` names it among all of them. `readOnly` keeps every item to
 * `list` and `read` (a chat run's).
 */
export function itemGrants(shares: readonly GrantableShare[], options: { limit: number; readOnly?: boolean }): ItemGrant[] {
  const names = shareNames(shares);
  return [...shares]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
    .slice(0, options.limit)
    .map((share) => ({
      node: share.nodeId,
      root: share.rootId,
      actions: options.readOnly ? actionsFor('view') : actionsFor(share.level),
      as: names.get(share.id)!,
    }));
}

/** The path an item is at for its person: `/Shared with you/<as>`. */
export const sharedPath = (as: string): string => `/${SHARED_WITH_YOU}/${as}`;

/** "Shared with Sam Taylor", "Shared with Sam Taylor and Dana Brooks", "Shared with Sam Taylor and 2 others". */
export function sharedWithText(names: readonly string[]): string {
  if (!names.length) return '';
  if (names.length === 1) return `Shared with ${names[0]}`;
  if (names.length === 2) return `Shared with ${names[0]} and ${names[1]}`;
  return `Shared with ${names[0]} and ${names.length - 1} others`;
}

/** What a chat run's agent is told when its person's files include items others shared with them. */
export const SHARED_WITH_YOU_NOTE = `Files others shared with the person are at /${SHARED_WITH_YOU} (read only).`;

/** A query on the database: a DataSource's or an EntityManager's `query`. */
export type ShareQuery = (sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>;

/**
 * The `items` claim of a person's tokens in a workspace (contracts/person-shares.md, "Storage
 * access"): every item shared with them, the newest `MAX_TOKEN_ITEMS`, named as Shared with you
 * names them. Not checked against storage: the storage service reaches an item only while it is
 * live in its owner's My files.
 */
export async function sharedItemGrants(query: ShareQuery, workspaceId: string, userId: string, options: { readOnly: boolean; limit: number }): Promise<ItemGrant[]> {
  const rows = (await query(
    `SELECT s."id", s."node_id", s."root_id", s."level", s."name", s."kind", s."created_at", COALESCE(NULLIF(trim(o."name"), ''), o."email") AS "sharer"
       FROM "person_shares" s LEFT JOIN "users" o ON o."id" = s."owner_user_id"
      WHERE s."workspace_id" = $1 AND s."user_id" = $2`,
    [workspaceId, userId],
  )) as Array<{ id: string; node_id: string; root_id: string; level: ShareLevel; name: string; kind: 'file' | 'folder'; created_at: Date; sharer: string | null }>;
  return itemGrants(
    rows
      .filter((row) => typeof row.node_id === 'string' && typeof row.root_id === 'string' && typeof row.name === 'string')
      .map((row) => ({
      id: row.id,
      nodeId: row.node_id,
      rootId: row.root_id,
      level: row.level,
      name: row.name,
      kind: row.kind,
      sharerName: row.sharer ?? 'Someone',
      createdAt: new Date(row.created_at),
      })),
    options,
  );
}
