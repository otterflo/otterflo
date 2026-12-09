// The limits and fixed words of memory files (contracts/memory.md, "The MEMORY.md file",
// "Limits"; "Run start", "Budget"). Framework-free.

/** The name of every memory file, compared in any letter case; Otterflo makes it so. */
export const MEMORY_FILE = 'MEMORY.md';

/** A fact's text as Otterflo writes it: 1 to 280 characters, one line. */
export const FACT_MAX_CHARS = 280;
/** A longer line a person wrote is kept, and loaded cut to this. */
export const FACT_LOAD_CHARS = 500;
/** Current facts per file. */
export const MAX_CURRENT = 150;
/** Current facts in the workspace's file. */
export const MAX_CURRENT_WORKSPACE = 100;
/** Past facts per file: Otterflo's own writes drop the oldest beyond it. */
export const MAX_PAST = 300;
/** The most of a file the index reads; past it the file has the problem `over_limit`. */
export const MAX_FILE_BYTES = 65_536;

/** How someone likes work done; a state of things; a dated plan; a choice made; something that recurs. */
export const FACT_KINDS = ['preference', 'fact', 'date', 'decision', 'routine'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

/** Whether `value` is a known kind. */
export const isFactKind = (value: unknown): value is FactKind => typeof value === 'string' && (FACT_KINDS as readonly string[]).includes(value);

/** A new file's first line. */
export const HEADER_TITLE = '# What Otterflo remembers';
/** A new file's header comment, under its title. */
export const HEADER_COMMENT =
  "<!-- otterflo:memory v1. One fact per line. Otterflo keeps the comment at the end of each line; change the words freely. Facts that changed move to Past. -->";

/** The run-start budget: 1,500 tokens (MEMORY_LOAD_TOKENS), counted as characters ÷ 4. */
export const MEMORY_LOAD_TOKENS = 1_500;
export const MEMORY_LOAD_CHARS = MEMORY_LOAD_TOKENS * 4;
/** Each scope that has facts gets at least this share of the budget. */
export const SCOPE_MIN_SHARE = 0.15;
