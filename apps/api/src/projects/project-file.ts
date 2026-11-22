// project.md: a project's details, in its folder (/Marketing/Spring launch/project.md).
//
//   ---
//   name: Spring launch
//   status: in_progress
//   lead: user:<id>
//   target_date: 2026-12-15
//   ---
//
// The project's name is its folder's name. `name` in the file is kept in step by the API, for
// people and agents reading the file. Framework-free.
import { isIsoDate, parseRef, Problems, readEnum, readText } from '../tasks/fields.js';
import { buildFrontMatterFile, readFrontMatter, setFrontMatter } from '../tasks/front-matter.js';

export const PROJECT_FILE_NAME = 'project.md';

export const PROJECT_STATUSES = ['backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const DEFAULT_PROJECT_STATUS: ProjectStatus = 'planned';

const STATUS_ALIASES: Record<string, ProjectStatus> = { cancelled: 'canceled', done: 'completed', active: 'in_progress' };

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
  error: string | null;
}

/** Reads project.md. Never throws: problems are reported in `error`. */
export function parseProjectFile(text: string): ParsedProjectFile {
  const { parts, data, error } = readFrontMatter(text);
  const empty: ParsedProjectFile = { name: null, status: DEFAULT_PROJECT_STATUS, lead: null, targetDate: null, error: null };
  if (error) return { ...empty, status: null, error };
  if (parts.yaml === null) return empty;

  const problems = new Problems();
  let status: ProjectStatus | null = DEFAULT_PROJECT_STATUS;
  if (data.status !== undefined && data.status !== null) {
    status = readEnum(data.status, PROJECT_STATUSES, STATUS_ALIASES);
    if (!status) problems.add(`The status "${String(data.status)}" should be one of ${PROJECT_STATUSES.join(', ')}.`);
  }

  let lead: string | null = null;
  if (data.lead !== undefined && data.lead !== null && data.lead !== '') {
    const ref = typeof data.lead === 'string' ? parseRef(data.lead) : null;
    if (ref?.type === 'user') lead = `user:${ref.id}`;
    else problems.add(`lead "${String(data.lead)}" should look like user:<id>.`);
  }

  let targetDate: string | null = null;
  if (data.target_date !== undefined && data.target_date !== null && data.target_date !== '') {
    if (isIsoDate(data.target_date)) targetDate = data.target_date;
    else problems.add(`The target date "${String(data.target_date)}" should look like 2026-12-15.`);
  }

  return { name: readText(data.name), status, lead, targetDate, error: problems.message };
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
}

/** Applies changes to project.md, keeping everything else in the file as it was. */
export function updateProjectFile(text: string, changes: ProjectChanges): string {
  return setFrontMatter(text, {
    name: changes.name,
    status: changes.status,
    lead: changes.lead,
    target_date: changes.targetDate,
  });
}
