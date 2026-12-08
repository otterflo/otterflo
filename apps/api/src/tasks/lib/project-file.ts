// project.md: a project's details, in its folder (/Marketing/projects/Spring launch/project.md).
//
//   ---
//   name: Spring launch
//   icon: 🌱
//   status: in_progress
//   lead: user:<id>
//   target_date: 2026-12-15
//   ---
//
// The project's name is its folder's name. `name` in the file is kept in step by the API, for
// people and agents reading the file. Framework-free.
// It is read as forgivingly as a task file (front-matter.ts): no last good read is kept for it.
import { readIcon } from '../../item-icons/lib/icon-value.js';
import { holdsKey, isIsoDate, parseRef, Problems, quoteLine, readText, readWord } from './fields.js';
import { buildFrontMatterFile, type ReadOptions, readFrontMatter, setFrontMatter } from './front-matter.js';

export const PROJECT_FILE_NAME = 'project.md';

export const PROJECT_STATUSES = ['backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const DEFAULT_PROJECT_STATUS: ProjectStatus = 'planned';

const STATUS_ALIASES: Record<string, ProjectStatus> = { cancelled: 'canceled', done: 'completed', active: 'in_progress' }; // spelling: allow, people write the British spelling too
const STATUS_NAMES = 'Backlog, Planned, In progress, Paused, Completed or Canceled';

/** The keys in the order project.md lists them; `icon` (contracts/icons-and-design-links.md) after `name`. */
const PROJECT_KEYS = ['name', 'icon', 'status', 'lead', 'target_date'] as const;
const EXAMPLE: Record<Exclude<(typeof PROJECT_KEYS)[number], 'icon'>, string> = {
  name: 'name: Spring launch',
  status: 'status: planned',
  lead: 'lead: user:<id>',
  target_date: 'target_date: 2026-12-15',
};

/** Lines at the top of a project.md without an opening "---" are its front matter with two of its keys. */
const READ: ReadOptions = { unopened: (keys) => PROJECT_KEYS.filter((key) => key !== 'icon' && keys.has(key)).length >= 2 };

export interface ProjectFields {
  status: ProjectStatus | null;
  /** "user:<id>". */
  lead: string | null;
  /** YYYY-MM-DD. */
  targetDate: string | null;
}

export interface ParsedProjectFile extends ProjectFields {
  /** `name` in the file, if any. */
  name: string | null;
  /** The project's icon, or null (a value that isn't one reads as none, never as an error). */
  icon: string | null;
  /** Why the file can't be read, in plain words, or null. */
  error: string | null;
}

const shown = (value: unknown) => quoteLine(typeof value === 'string' ? value : JSON.stringify(value) ?? String(value));

/** Reads project.md, forgivingly. Never throws: problems are reported in `error`. */
export function parseProjectFile(text: string): ParsedProjectFile {
  const { parts, data, strays } = readFrontMatter(text, READ);
  const empty: ParsedProjectFile = { name: null, icon: null, status: DEFAULT_PROJECT_STATUS, lead: null, targetDate: null, error: null };
  if (parts.yaml === null) return empty;

  const problems = new Problems();
  const has = (key: string) => data[key] !== undefined && data[key] !== null && data[key] !== '';
  /** A line that isn't "key: value" but holds the key, when no other line gives it. */
  const stray = (key: keyof typeof EXAMPLE): boolean => {
    const line = has(key) ? undefined : strays.find((s) => holdsKey(s, key));
    if (line) problems.add(`Otterflo can't read the line "${quoteLine(line)}". Put a colon after ${key}, as in "${EXAMPLE[key]}".`);
    return !!line;
  };

  let status: ProjectStatus | null = DEFAULT_PROJECT_STATUS;
  if (has('status')) {
    status = readWord(data.status, PROJECT_STATUSES, STATUS_ALIASES).value;
    if (!status) problems.add(`The status "${shown(data.status)}" isn't one Otterflo knows. Pick ${STATUS_NAMES}.`);
  } else if (stray('status')) {
    status = null;
  }

  let lead: string | null = null;
  if (has('lead')) {
    const ref = typeof data.lead === 'string' ? parseRef(data.lead) : null;
    if (ref?.type === 'user') lead = `user:${ref.id}`;
    else problems.add(`Otterflo can't tell who the lead "${shown(data.lead)}" is. Write it as user:<id>, or pick a lead in Otterflo.`);
  } else {
    stray('lead');
  }

  let targetDate: string | null = null;
  if (has('target_date')) {
    if (isIsoDate(data.target_date)) targetDate = data.target_date;
    else problems.add(`The target date "${shown(data.target_date)}" isn't a date Otterflo can read. Write it like 2026-12-15.`);
  } else {
    stray('target_date');
  }

  // `name` isn't read for the project (its folder's name is), so a line for it that can't be read isn't a problem.
  return { name: readText(data.name), icon: readIcon(data.icon), status, lead, targetDate, error: problems.message };
}

export function renderProjectFile(name: string, fields: ProjectFields): string {
  return buildFrontMatterFile(
    [
      ['name', name],
      ['status', fields.status ?? DEFAULT_PROJECT_STATUS],
      ['lead', fields.lead],
      ['target_date', fields.targetDate],
    ],
    '',
  );
}

/** Changes to project.md. Undefined leaves a field alone; null clears it. */
export interface ProjectChanges {
  name?: string;
  status?: ProjectStatus;
  lead?: string | null;
  targetDate?: string | null;
  /** People only; null removes the line. */
  icon?: string | null;
}

/**
 * Applies changes to project.md, keeping everything else in the file as it was. Front matter
 * that read only with recovery is rewritten whole, cleanly.
 */
export function updateProjectFile(text: string, changes: ProjectChanges): string {
  return setFrontMatter(
    text,
    {
      name: changes.name,
      icon: changes.icon,
      status: changes.status,
      lead: changes.lead,
      target_date: changes.targetDate,
    },
    { ...READ, order: PROJECT_KEYS },
  );
}
