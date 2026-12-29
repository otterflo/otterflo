// What a chat's runs used, for one reader and many runs at once (contracts/chat-sharing.md, "Hidden
// parts"): a run's summary and error are hidden from a reader who can't open something it used, as
// its events and its messages are (hidden-parts.ts). For lists. Framework-free.
import { hiddenBy, hiddenChats, type Reader } from './hidden-parts.js';
import { ACCOUNT_USE_ROWS, type PluginReader, type RunQuery, USES_NO_PLUGINS } from './plugin-uses.js';
import { SEES_NO_SOURCES, type SourceReader, usesOfKeys } from './source-uses.js';

/** What a reader can open now, for what chat runs used. The last three are asked for only when a run used one. */
export interface RunUsesReader {
  userId: string;
  /** The folders, to a reader of this chat: its own files are theirs too. */
  folders(chatId: string | null): Reader;
  sources(): Promise<SourceReader>;
  plugins(): Promise<PluginReader>;
  /** Of these chats, the ones they can read. */
  chats(chatIds: readonly string[]): Promise<ReadonlySet<string>>;
}

/**
 * Everything these runs used, each once: the folders, data sources, app accounts and chats recorded
 * with their steps and cards, and what their calls to the source tools ran as. `unrecorded`: the
 * agent wrote before uses were kept.
 */
const USES = `SELECT rr."run_id", 'root' AS "kind", u."use"::text AS "use" FROM "run_roots" rr, unnest(rr."roots") AS u("use") WHERE rr."run_id" = ANY($1::uuid[])
  UNION SELECT rr."run_id", 'source', u."use" FROM "run_roots" rr, unnest(rr."sources") AS u("use") WHERE rr."run_id" = ANY($1::uuid[])
  UNION SELECT rc."run_id", 'source', rc."source_id"::text || ':' || rc."audience_key" || ':' || rc."levels_id" FROM "run_source_calls" rc WHERE rc."run_id" = ANY($1::uuid[])
  UNION SELECT rr."run_id", 'account', u."use"::text FROM "run_roots" rr, unnest(rr."plugins") AS u("use") WHERE rr."run_id" = ANY($1::uuid[]) AND ${ACCOUNT_USE_ROWS}
  UNION SELECT rr."run_id", 'chat', u."use"::text FROM "run_roots" rr, unnest(rr."chats") AS u("use") WHERE rr."run_id" = ANY($1::uuid[])
  UNION SELECT m."run_id", 'unrecorded', '' FROM "chat_messages" m WHERE m."run_id" = ANY($1::uuid[]) AND m."role" = 'assistant' AND (m."source_roots" IS NULL OR m."source_uses" IS NULL)`;

type UseKind = 'root' | 'source' | 'account' | 'chat' | 'unrecorded';

/** Everything a run used, each once; `sources` as `run_roots.sources` keeps them. */
export interface RunUses {
  roots: string[];
  sources: string[];
  accounts: string[];
  chats: string[];
  /** Its agent wrote before uses were kept: what else it used isn't known. */
  unrecorded: boolean;
}

/** What each of these runs used. One that used nothing is left out. */
export async function usesOfRuns(query: RunQuery, runIds: readonly string[]): Promise<Map<string, RunUses>> {
  const uses = new Map<string, RunUses>();
  if (!runIds.length) return uses;
  for (const { run_id, kind, use } of (await query(USES, [runIds])) as Array<{ run_id: string; kind: UseKind; use: string }>) {
    const of = uses.get(run_id) ?? { roots: [], sources: [], accounts: [], chats: [], unrecorded: false };
    uses.set(run_id, of);
    if (kind === 'unrecorded') of.unrecorded = true;
    else of[`${kind}s`].push(use);
  }
  return uses;
}

const NOTHING: RunUses = { roots: [], sources: [], accounts: [], chats: [], unrecorded: false };

/**
 * Of these runs of chats the reader reads, the ones whose words they don't see: a run that used a
 * folder, a data source, an app account or a chat they can't open now. Task runs follow
 * `taskRunsHiddenFrom` (plugin-uses.ts).
 */
export async function chatRunsHiddenFrom(
  query: RunQuery,
  reader: RunUsesReader,
  runs: ReadonlyArray<{ id: string; kind: string; chatId: string | null; startedBy: string }>,
): Promise<Set<string>> {
  const chatRuns = runs.filter((run) => run.kind !== 'task');
  if (!chatRuns.length) return new Set();
  const uses = await usesOfRuns(query, chatRuns.map((run) => run.id));
  const all = [...uses.values()];
  const chats = [...new Set(all.flatMap((used) => used.chats))];
  const [sources, plugins, readable] = await Promise.all([
    all.some((used) => used.sources.length) ? reader.sources() : SEES_NO_SOURCES,
    all.some((used) => used.accounts.length) ? reader.plugins() : USES_NO_PLUGINS,
    chats.length ? reader.chats(chats) : new Set<string>(),
  ]);
  const hidden = new Set<string>();
  for (const run of chatRuns) {
    const used = uses.get(run.id) ?? NOTHING;
    const places = hiddenBy(used.roots, usesOfKeys(used.sources), reader.folders(run.chatId), sources, { accounts: used.accounts, reader: plugins });
    // Nothing on record of what it read: only its person sees what it wrote.
    const unknown = used.unrecorded && run.startedBy !== reader.userId;
    if (places || unknown || hiddenChats(used.chats, readable).length) hidden.add(run.id);
  }
  return hidden;
}
