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
  if (typeof value !== 'string') return null;
  const word = normalizeWord(value);
  if ((allowed as readonly string[]).includes(word)) return word as T;
  return aliases[word] ?? null;
}

/** A front matter value as trimmed text, or null when it's empty or not text-like. */
export function readText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/** Collects problems with a file, for its error flag. */
export class Problems {
  private readonly list: string[] = [];

  add(message: string): void {
    this.list.push(message);
  }

  get message(): string | null {
    return this.list.length ? this.list.join(' ') : null;
  }
}
