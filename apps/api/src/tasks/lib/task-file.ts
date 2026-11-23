// Task files: Markdown with front matter, in a tasks/ folder (docs/specs/tasks-and-projects.md).
//
//   ---
//   id: MKT-12
//   title: Draft launch emails
//   status: in_progress
//   priority: high
//   assignee: agent:claude-code
//   started_by: user:<id>
//   labels: [email, launch]
//   due: 2026-12-04
//   rank: a0V
//   ---
//
//   The description, in Markdown.
//
// Framework-free.
import { isIsoDate, parseRef, Problems, readEnum, readText } from './fields.js';
import { buildFrontMatterFile, joinFrontMatter, readFrontMatter, setFrontMatter, splitFrontMatter } from './front-matter.js';
import { isRank } from './rank.js';

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** A file without `status` is in Todo, like a task created without one. */
export const DEFAULT_TASK_STATUS: TaskStatus = 'todo';
export const DEFAULT_TASK_PRIORITY: TaskPriority = 'none';

const STATUS_ALIASES: Record<string, TaskStatus> = {
  cancelled: 'canceled',
  to_do: 'todo',
  inprogress: 'in_progress',
  review: 'in_review',
  inreview: 'in_review',
  completed: 'done',
};
const PRIORITY_ALIASES: Record<string, TaskPriority> = { no_priority: 'none' };

/** "MKT-12": a team key, a dash and the team's task number. */
export const TASK_ID_PATTERN = '^[A-Za-z]{2,5}-[0-9]{1,9}$';
const TASK_ID = /^([A-Za-z]{2,5})-([0-9]{1,9})$/;

export function parseTaskId(value: string): { id: string; key: string; number: number } | null {
  const match = TASK_ID.exec(value.trim());
  if (!match) return null;
  const key = match[1]!.toUpperCase();
  const number = Number(match[2]);
  return { id: `${key}-${number}`, key, number };
}

/** "MKT-12 Draft launch emails.md" → { id: "MKT-12", title: "Draft launch emails" }. */
export function readTaskFileName(name: string): { id: string | null; title: string } {
  const stem = name.replace(/\.md$/i, '').trim();
  const match = /^([A-Za-z]{2,5}-[0-9]{1,9})(?:\s+(.*))?$/.exec(stem);
  if (!match) return { id: null, title: stem };
  return { id: parseTaskId(match[1]!)!.id, title: (match[2] ?? '').trim() || stem };
}

/** Characters left out of file names, so files sync to every desktop. */
const UNSAFE_NAME_CHARACTERS = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
const MAX_TITLE_IN_NAME = 80;

/** The file name for a task: "MKT-12 Draft launch emails.md". */
export function taskFileName(id: string, title: string): string {
  let clean = title.replace(UNSAFE_NAME_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length > MAX_TITLE_IN_NAME) {
    const cut = clean.slice(0, MAX_TITLE_IN_NAME);
    clean = (cut.lastIndexOf(' ') > 40 ? cut.slice(0, cut.lastIndexOf(' ')) : cut).trim();
  }
  while (Buffer.byteLength(clean) > 200) clean = clean.slice(0, -1);
  clean = clean.replace(/[. ]+$/, '');
  return clean ? `${id} ${clean}.md` : `${id}.md`;
}

export interface TaskFields {
  /** The readable ID, "MKT-12"; null when the file has none. */
  id: string | null;
  title: string;
  /** Null when the file's status isn't one of TASK_STATUSES. */
  status: TaskStatus | null;
  priority: TaskPriority | null;
  /** "user:<id>" or "agent:<id>". */
  assignee: string | null;
  /** "user:<id>": who started the agent run on this task. */
  startedBy: string | null;
  labels: string[];
  /** YYYY-MM-DD. */
  due: string | null;
  rank: string | null;
}

export interface ParsedTaskFile extends TaskFields {
  /** The Markdown after the front matter. */
  description: string;
  /** Why the file is not a valid task, or null. The other fields hold what could be read. */
  error: string | null;
}

/** The description in a body: without the blank line after the front matter and trailing space. */
export function descriptionOf(body: string): string {
  // trimEnd, not /\s+$/: that regex is quadratic on a long run of spaces mid-text, and a task
  // file is anyone's input.
  return body.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}

const bodyFor = (description: string) => (description.trim() ? `\n${description.trimEnd()}\n` : '');

/** Reads a task file. Never throws: problems are reported in `error`. */
export function parseTaskFile(text: string, fileName: string): ParsedTaskFile {
  const fromName = readTaskFileName(fileName);
  const { parts, data, error } = readFrontMatter(text);
  const description = descriptionOf(parts.body);
  const problems = new Problems();
  const fallback: ParsedTaskFile = {
    id: fromName.id,
    title: fromName.title,
    status: null,
    priority: null,
    assignee: null,
    startedBy: null,
    labels: [],
    due: null,
    rank: null,
    description,
    error: null,
  };
  if (error) return { ...fallback, error };
  if (parts.yaml === null) {
    return { ...fallback, error: 'No front matter. A task file starts with a "---" block with its id, title and status.' };
  }

  let id = fromName.id;
  const rawId = readText(data.id);
  if (rawId) {
    const parsed = parseTaskId(rawId);
    if (parsed) id = parsed.id;
    else problems.add(`The id "${rawId}" should look like MKT-12.`);
  } else if (!id) {
    problems.add('No id. Add one such as MKT-12, or create tasks with the API.');
  }

  const title = readText(data.title) ?? fromName.title;

  let status: TaskStatus | null = DEFAULT_TASK_STATUS;
  if (data.status !== undefined && data.status !== null) {
    status = readEnum(data.status, TASK_STATUSES, STATUS_ALIASES);
    if (!status) problems.add(`The status "${String(data.status)}" should be one of ${TASK_STATUSES.join(', ')}.`);
  }

  let priority: TaskPriority | null = DEFAULT_TASK_PRIORITY;
  if (data.priority !== undefined && data.priority !== null) {
    priority = readEnum(data.priority, TASK_PRIORITIES, PRIORITY_ALIASES);
    if (!priority) problems.add(`The priority "${String(data.priority)}" should be one of ${TASK_PRIORITIES.join(', ')}.`);
  }

  const assignee = readRef(data.assignee, 'assignee', ['user', 'agent'], problems);
  const startedBy = readRef(data.started_by, 'started_by', ['user'], problems);

  let labels: string[] = [];
  if (Array.isArray(data.labels)) {
    labels = data.labels.map((label) => readText(label)).filter((label): label is string => !!label);
  } else if (typeof data.labels === 'string') {
    labels = data.labels.split(',').map((label) => label.trim()).filter(Boolean);
  } else if (data.labels !== undefined && data.labels !== null) {
    problems.add('labels should be a list, such as [email, launch].');
  }
  labels = [...new Set(labels)];

  let due: string | null = null;
  if (data.due !== undefined && data.due !== null && data.due !== '') {
    if (isIsoDate(data.due)) due = data.due;
    else problems.add(`The due date "${String(data.due)}" should look like 2026-12-04.`);
  }

  let rank: string | null = null;
  if (data.rank !== undefined && data.rank !== null && data.rank !== '') {
    const raw = String(data.rank);
    if (isRank(raw)) rank = raw;
    else problems.add(`The rank "${raw}" is not a valid rank.`);
  }

  return { id, title, status, priority, assignee, startedBy, labels, due, rank, description, error: problems.message };
}

function readRef(value: unknown, field: string, types: Array<'user' | 'agent'>, problems: Problems): string | null {
  if (value === undefined || value === null || value === '') return null;
  const ref = typeof value === 'string' ? parseRef(value) : null;
  if (ref && types.includes(ref.type)) return `${ref.type}:${ref.id}`;
  const shape = types.map((type) => `${type}:<id>`).join(' or ');
  problems.add(`${field} "${String(value)}" should look like ${shape}.`);
  return null;
}

/** A new task file. */
export function renderTaskFile(fields: TaskFields & { id: string }, description = ''): string {
  return buildFrontMatterFile(
    [
      ['id', fields.id],
      ['title', fields.title],
      ['status', fields.status ?? DEFAULT_TASK_STATUS],
      ['priority', fields.priority ?? DEFAULT_TASK_PRIORITY],
      ['assignee', fields.assignee],
      ['started_by', fields.startedBy],
      ['labels', fields.labels.length ? fields.labels : null],
      ['due', fields.due],
      ['rank', fields.rank],
    ],
    bodyFor(description),
  );
}

/** Changes to a task. Undefined leaves a field alone; null clears it. */
export interface TaskChanges {
  title?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee?: string | null;
  startedBy?: string | null;
  labels?: string[];
  due?: string | null;
  rank?: string | null;
  description?: string;
}

/**
 * Applies changes to a task file's text. Only the changed front matter values are rewritten;
 * other keys (known or not), comments and the body stay exactly as they were, unless the
 * description itself changes.
 */
export function updateTaskFile(text: string, changes: TaskChanges): string {
  let next = setFrontMatter(text, {
    title: changes.title,
    status: changes.status,
    priority: changes.priority,
    assignee: changes.assignee,
    started_by: changes.startedBy,
    labels: changes.labels === undefined ? undefined : changes.labels.length ? changes.labels : null,
    due: changes.due,
    rank: changes.rank,
  });
  if (changes.description !== undefined) {
    const parts = splitFrontMatter(next);
    if (descriptionOf(parts.body) !== changes.description.trimEnd()) {
      next = joinFrontMatter({ ...parts, body: bodyFor(changes.description) });
    }
  }
  return next;
}
