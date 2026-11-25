// Values shared by task files and project.md. Framework-free.

/** "user:<id>" or "agent:<id>": who a task is assigned to, who started it, a project's lead. */
export type RefType = 'user' | 'agent';

export interface ParsedRef {
  type: RefType;
  id: string;
}

const REF = /^(user|agent):([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;

export function parseRef(value: string): ParsedRef | null {
  const match = REF.exec(value.trim());
  return match ? { type: match[1] as RefType, id: match[2]! } : null;
}

export const formatRef = (ref: ParsedRef) => `${ref.type}:${ref.id}`;

/** A calendar date, YYYY-MM-DD, that exists. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** "In progress", "in-progress" and "IN_PROGRESS" all read as "in_progress". */
export function normalizeWord(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** Reads an enum value leniently; null when it isn't one of `allowed`. */
export function readEnum<T extends string>(value: unknown, allowed: readonly T[], aliases: Record<string, T> = {}): T | null {
  return readWord(value, allowed, aliases).value;
}

/**
 * Reads an enum value leniently: in any case, with spaces, dashes or underscores, or as one of
 * `aliases` (with or without apostrophes: "won't do"). `recovered` when it wasn't written the
 * way `allowed` spells it.
 */
export function readWord<T extends string>(
  value: unknown,
  allowed: readonly T[],
  aliases: Record<string, T> = {},
): { value: T | null; recovered: boolean } {
  if (typeof value !== 'string') return { value: null, recovered: false };
  const list = allowed as readonly string[];
  if (list.includes(value.trim())) return { value: value.trim() as T, recovered: false };
  const word = normalizeWord(value);
  const found = list.includes(word) ? (word as T) : (aliases[word] ?? aliases[word.replace(/['’]/g, '')] ?? null);
  return { value: found, recovered: found !== null };
}

/** Whether a line that isn't "key: value" starts with `key` ("status doing" holds `status`). */
export function holdsKey(line: string, key: string): boolean {
  let pattern = KEY_PATTERNS.get(key);
  if (!pattern) KEY_PATTERNS.set(key, (pattern = new RegExp(`^${key.replace(/_/g, '[ _-]?')}(?![A-Za-z0-9_])`, 'i')));
  return pattern.test(line.trim());
}
const KEY_PATTERNS = new Map<string, RegExp>();

/** A line as a person wrote it, short enough for a message. */
export function quoteLine(line: string): string {
  const trimmed = line.trim();
  return trimmed.length > 60 ? `${trimmed.slice(0, 57).trimEnd()}…` : trimmed;
}

/** A front matter value as trimmed text, or null when it's empty or not text-like. */
export function readText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/**
 * Collects problems with a file, for its error flag. Messages are for the person who has to fix
 * the file, who may not be technical: they say which field and what to do, in plain words.
 */
export class Problems {
  private readonly list: string[] = [];

  add(message: string): void {
    this.list.push(message);
  }

  get count(): number {
    return this.list.length;
  }

  get message(): string | null {
    return this.list.length ? this.list.join(' ') : null;
  }
}
