// Data sources in shared chats (contracts/chat-sharing.md, "Hidden parts"): an agent that queried
// or described a data source for its person saw each column at its person's audience's level then
// (visible, masked with a mask, or not at all). Those levels are recorded with the look, at the
// step and again when the call runs. A reader sees the step and what followed it only when their
// own levels now are at least as open on every one of those columns; anyone else gets them
// hidden, as after a folder they can't open. Tightening an audience later hides what its readers
// could see before; loosening one may show it. Worked out at every read. Framework-free.
import { createHash } from 'node:crypto';
import { audienceFor, type TableRules, tableRulesFor } from '../../sources/lib/rules.js';
import type { Audience, Mask, SourceCatalog, SourceRules } from '../../sources/lib/source-types.js';
import { OTTERFLO_SERVER } from './step-places.js';

/**
 * The levels a look saw a source's columns at: schema, table and column to `visible` or
 * `masked:<mask>`. A column left out was hidden from it.
 */
export type SeenLevels = Record<string, Record<string, Record<string, string>>>;

/**
 * One look at a data source: which source, as which audience (null: the default audience), and
 * the levels it saw (`levelsId`, a recorded level set). `levels` travels with a look worked out
 * now rather than read back from the database.
 */
export interface SourceUse {
  sourceId: string;
  audienceId: string | null;
  levelsId: string;
  levels?: SeenLevels;
}

/** A recorded level set: whose audience it was, and the levels. */
export interface LevelSet {
  audienceKey: string;
  levels: SeenLevels;
}

/** The Otterflo tools that read a data source's data or its columns. `list_sources` reads neither. */
export const SOURCE_TOOLS: ReadonlySet<string> = new Set(['query_source', 'describe_source']);

/** The name shown for a data source that no longer exists. */
export const GONE_SOURCE = 'a deleted data source';

const DEFAULT_KEY = 'default';

/** An audience as stored in keys and rows: its id, or `default`. */
export const audienceKey = (audienceId: string | null) => audienceId ?? DEFAULT_KEY;

/** Whether a step's tool reads a data source. */
export const isSourceTool = (tool: { name: string; server: string }) => tool.server === OTTERFLO_SERVER && SOURCE_TOOLS.has(tool.name);

/** A use as stored in SQL arrays: `<sourceId>:<audienceId or default>:<levelsId>`. */
export const useKey = (use: SourceUse) => `${use.sourceId}:${audienceKey(use.audienceId)}:${use.levelsId}`;

/** A key read back. One without its levels (or in any other shape) can't be checked: it has an empty `levelsId`, which no reader passes. */
export function parseUseKey(key: string): SourceUse | null {
  const [sourceId, audience, levelsId, ...rest] = key.split(':');
  if (!sourceId || !audience || rest.length) return null;
  return { sourceId, audienceId: audience === DEFAULT_KEY ? null : audience, levelsId: levelsId ?? '' };
}

/** The levels of the tables the runner is sent (`tableRulesFor`). */
export function levelsOf(tables: readonly TableRules[]): SeenLevels {
  const levels: SeenLevels = {};
  for (const table of tables) {
    for (const [column, rule] of Object.entries(table.columns)) {
      const value = rule.access === 'visible' ? 'visible' : `masked:${rule.mask ?? 'full'}`;
      ((levels[table.schema] ??= {})[table.table] ??= {})[column] = value;
    }
  }
  return levels;
}

/** The levels an audience (null: the default audience) has on a source now, as the runner would be sent them. */
export function levelsFor(source: { catalog: SourceCatalog | null; rules: SourceRules }, audienceId: string | null): SeenLevels {
  return levelsOf(tableRulesFor(source.catalog, source.rules, audienceId));
}

/** JSON with its keys in order, so equal levels give equal text. */
function canonical(levels: SeenLevels): string {
  const sorted = (value: Record<string, unknown>): unknown =>
    Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, typeof value[key] === 'object' && value[key] !== null ? sorted(value[key] as Record<string, unknown>) : value[key]]),
    );
  return JSON.stringify(sorted(levels));
}

/** A level set's id: the same source, audience and levels always give the same id. */
export function levelsIdOf(sourceId: string, audienceId: string | null, levels: SeenLevels): string {
  return createHash('sha256').update(`${sourceId}\n${audienceKey(audienceId)}\n${canonical(levels)}`).digest('hex').slice(0, 32);
}

/** A look at a source as an audience with these levels, carrying them. */
export function useWith(sourceId: string, audienceId: string | null, levels: SeenLevels): SourceUse {
  return { sourceId, audienceId, levelsId: levelsIdOf(sourceId, audienceId, levels), levels };
}

const MASK_FULL: Mask = 'full';

/** Whether one column's level shows at least as much as another's: visible, then a mask, then hidden. */
function asOpen(theirs: string | undefined, seen: string): boolean {
  if (!theirs) return false;
  if (theirs === 'visible') return true;
  if (seen === 'visible') return false;
  // Both masked: the same mask shows the same; anything shows at least as much as the full mask.
  return theirs === seen || seen === `masked:${MASK_FULL}`;
}

/** Whether `reader`'s levels are at least as open as `seen`'s on every column `seen` saw. */
export function seesAtLeast(reader: SeenLevels, seen: SeenLevels): boolean {
  for (const [schema, tables] of Object.entries(seen)) {
    for (const [table, columns] of Object.entries(tables)) {
      for (const [column, level] of Object.entries(columns)) {
        if (!asOpen(reader[schema]?.[table]?.[column], level)) return false;
      }
    }
  }
  return true;
}

/** Uses from stored keys, each once. Keys that don't parse are left out. */
export function usesOfKeys(keys: readonly string[]): SourceUse[] {
  return distinctUses(keys.map(parseUseKey).filter((use): use is SourceUse => use !== null));
}

/** Uses from an event's stored data (`sourceUses`), or null when it has none on record. */
export function recordedUses(value: unknown): SourceUse[] | null {
  if (!Array.isArray(value)) return null;
  const uses: SourceUse[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { sourceId, audienceId, levelsId } = item as Record<string, unknown>;
    if (typeof sourceId !== 'string') continue;
    // A use without its levels can't be checked: an empty id, which no reader passes.
    uses.push({ sourceId, audienceId: typeof audienceId === 'string' ? audienceId : null, levelsId: typeof levelsId === 'string' ? levelsId : '' });
  }
  return uses;
}

/** Each use once, in order. */
export function distinctUses(uses: Iterable<SourceUse>): SourceUse[] {
  const seen = new Map<string, SourceUse>();
  for (const use of uses) if (!seen.has(useKey(use))) seen.set(useKey(use), use);
  return [...seen.values()];
}

/** A source as the rule needs it: its name, folder, audiences, catalog and column rules now, and its recorded level sets. */
export interface SourceFacts {
  id: string;
  name: string;
  teamId: string;
  audiences: Audience[];
  rules: SourceRules;
  catalog: SourceCatalog | null;
  /** The level sets recorded for looks at it, by id. */
  levelSets: ReadonlyMap<string, LevelSet>;
}

/** One reader's view of a workspace's data sources, as their teams and the rules are now. */
export interface SourceReader {
  /** Whether what an agent saw as this use may be shown to the reader. */
  canSee(use: SourceUse): boolean;
  /** The source's name now, for "Hidden: used Larkspur". */
  nameOf(sourceId: string): string;
}

/**
 * A reader sees a use when the source still exists, the levels it saw are on record, and the
 * reader's levels on the source now (their audience's, under the current rules) are at least as
 * open on every column it saw. Being in the same audience isn't enough: an audience tightened
 * since shows its readers less than the agent saw. `teamIds` are General and the reader's teams;
 * null when the reader is no longer a member of the workspace: they see none.
 */
export function sourceReaderFor(sources: readonly SourceFacts[], teamIds: ReadonlySet<string> | null): SourceReader {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const theirs = new Map<string, SeenLevels>();
  const readerLevels = (source: SourceFacts) => {
    let levels = theirs.get(source.id);
    if (!levels) {
      levels = levelsFor(source, audienceFor(source.audiences, teamIds ?? [])?.id ?? null);
      theirs.set(source.id, levels);
    }
    return levels;
  };
  return {
    canSee: (use) => {
      const source = byId.get(use.sourceId);
      if (!source || !teamIds) return false;
      const seen = use.levels ?? source.levelSets.get(use.levelsId)?.levels;
      if (!seen) return false;
      return seesAtLeast(readerLevels(source), seen);
    },
    nameOf: (sourceId) => byId.get(sourceId)?.name ?? GONE_SOURCE,
  };
}

/** A reader who sees no use: for code paths that were given no data sources. */
export const SEES_NO_SOURCES: SourceReader = { canSee: () => false, nameOf: () => GONE_SOURCE };

/** The uses the reader can't see, each once. */
export function hiddenUses(uses: Iterable<SourceUse>, reader: SourceReader): SourceUse[] {
  return distinctUses([...uses].filter((use) => !reader.canSee(use)));
}

/** The names of the uses' sources, each once. */
export function sourceNames(uses: readonly SourceUse[], reader: SourceReader): string[] {
  return [...new Set(uses.map((use) => reader.nameOf(use.sourceId)))];
}

/** Every recorded use a reader can see on these sources: for SQL that keeps to them (search). */
export function visibleKeys(sources: readonly SourceFacts[], reader: SourceReader): string[] {
  const keys: string[] = [];
  for (const source of sources) {
    for (const [levelsId, set] of source.levelSets) {
      const use = { sourceId: source.id, audienceId: set.audienceKey === DEFAULT_KEY ? null : set.audienceKey, levelsId };
      if (reader.canSee(use)) keys.push(useKey(use));
    }
  }
  return keys;
}

/**
 * The uses a step had at read time. Recorded at step time: its own (one source, as its person's
 * audience then), or for a step whose source couldn't be told (`all`), every source its person
 * could query then. Plus what the run's calls actually ran as (`calls`): for the same sources, or
 * all of them when the source couldn't be told. A step of a source tool stored before this was
 * recorded counts as every source its person can query now (`personNow`), and all calls.
 */
export function stepUses(input: {
  tool: { name: string; server: string } | null;
  recorded: SourceUse[] | null;
  all: boolean;
  calls: readonly SourceUse[];
  personNow: readonly SourceUse[];
}): SourceUse[] {
  const { tool, recorded, all, calls, personNow } = input;
  if (recorded === null) return tool && isSourceTool(tool) ? distinctUses([...personNow, ...calls]) : [];
  if (all) return distinctUses([...recorded, ...calls]);
  const sources = new Set(recorded.map((use) => use.sourceId));
  return distinctUses([...recorded, ...calls.filter((use) => sources.has(use.sourceId))]);
}

/** The uses a person has on these sources now: each source they can query, as their audience, with its levels now. */
export function personUses(
  sources: readonly SourceFacts[],
  person: { manager: boolean; teamIds: ReadonlySet<string> } | null,
): SourceUse[] {
  if (!person) return [];
  return sources
    .filter((source) => person.manager || person.teamIds.has(source.teamId))
    .map((source) => {
      const audienceId = audienceFor(source.audiences, person.teamIds)?.id ?? null;
      return useWith(source.id, audienceId, levelsFor(source, audienceId));
    });
}
