// The files messages are about (contracts/product-api.md, "What a message is about"): who sees one,
// by the folder it was in when the message was sent and by the one it is in now. An attachment is
// only an id, which its folder guards; this also has a name and quoted words, so a file that has
// moved since takes them with it, and so does a design or a project, which is a folder: the file
// that makes it one says where it is. Framework-free: it takes the query function.
import { attachmentFor, type Reader } from '../../sharing/lib/hidden-parts.js';
import type { StoredAbout } from './message-about.js';

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/**
 * The share root each of these files is in now, by the search index, which follows their moves and
 * deletes. Folders, a chat's own files and My files are never in it.
 */
export async function fileRootsNow(query: Query, nodeIds: Iterable<string>): Promise<Map<string, string>> {
  const ids = [...new Set(nodeIds)];
  if (!ids.length) return new Map();
  const rows = (await query(
    `SELECT "node_id", "root_id" FROM "search_documents"
     WHERE "node_id" = ANY($1::uuid[]) AND "kind" IN ('file', 'task') AND "part" = 0 AND "root_id" IS NOT NULL`,
    [ids],
  )) as Array<{ node_id: string; root_id: string }>;
  return new Map(rows.map((row) => [row.node_id, row.root_id]));
}

/** What is kept of a file an index had when the message was sent: once it has it no more, the file is gone, or in someone's Private. */
export const KNOWN_FILE = { known: true } as const;

/** What is kept to tell where a file or folder is later. A folder no file marks has none: no index follows it. */
export interface FilePlace {
  /** For a folder, the file in it that makes it a design or a project: it goes where the folder goes. */
  marker?: string;
  /** The index had the file (or the marker) when the message was sent. */
  known?: true;
  /** It didn't yet, and this is when: a file reaches the index a moment after it is made. */
  since?: number;
}

/** How long a file may be missing from the index without having gone. */
const INDEX_LAG_MS = 10 * 60_000;

/** The file whose folder in the index is where the thing is now. */
export function followedFile(about: StoredAbout): string {
  const marker = about.rule?.marker;
  return typeof marker === 'string' ? marker : (about.file?.nodeId ?? about.id);
}

/** The team's folder a message is about that no index follows: one no file marks as a design or a project. Storage says where it is. Null for anything else. */
export function unfollowedFolder({ file, rule }: StoredAbout): string | null {
  return file?.rootId && !file.myFile && !file.chatFile && !rule ? file.nodeId : null;
}

/**
 * Whether a reader could open the file a message is about: both the folder it was in when the
 * message was sent, as for an attachment, and the one it is in now (`rootNow`, null when its index
 * has it no more). Of a file that went, only its sender still sees what they sent.
 */
export function fileOpen({ about, own }: { about: StoredAbout; own: boolean }, reader: Reader, rootNow: string | null, now = Date.now()): boolean {
  if (!about.file || 'hidden' in attachmentFor(about.file, reader, own)) return false;
  if (rootNow) return reader.canOpen(rootNow);
  const { known, since }: FilePlace = about.rule ?? {};
  return own || !(known === true || (typeof since === 'number' && now - since > INDEX_LAG_MS));
}
