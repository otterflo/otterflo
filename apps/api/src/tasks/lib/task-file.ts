// Task files: Markdown with front matter, in a tasks/ folder (docs/specs/tasks-and-projects.md).
//
//   ---
//   id: MKT-12
//   title: Draft launch emails
//   icon: 📣
//   status: in_progress
//   priority: high
//   assignee: agent:claude-code
//   reviewer: user:<id>
//   started_by: user:<id>
//   labels: [email, launch]
//   due: 2026-12-04
//   design: /Marketing/Projects/Spring launch/Social posts
//   parent: MKT-11
//   rank: a0V
//   ---
//
//   The description, in Markdown.
//
// Reading is forgiving (contracts/tasks-api.md, "Files that don't read cleanly"): front matter that
// isn't valid YAML or lost a "---" line still reads (front-matter.ts), and so do status and
// priority words people use for Otterflo's ("doing", "p1"). Those files read with `recovered`.
// What can't be read even so is listed in `unreadable`, and `error` says what to do in plain
// words, for a person who may not be technical: never "YAML" or "front matter".
//
// Framework-free.
import { readIcon } from '../../item-icons/lib/icon-value.js';
import { readDesignPath } from './design-path.js';
import { holdsKey, isIsoDate, parseRef, Problems, quoteLine, readText, readWord } from './fields.js';
import { buildFrontMatterFile, joinFrontMatter, readFrontMatter, rebuildFrontMatter, setFrontMatter, splitFrontMatter } from './front-matter.js';
import { isRank } from './rank.js';

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** A file without `status` is in To do, like a task created without one. */
export const DEFAULT_TASK_STATUS: TaskStatus = 'todo';
export const DEFAULT_TASK_PRIORITY: TaskPriority = 'none';

/** Words people use for the statuses, after normalizeWord (lower case, spaces and dashes as "_"). */
const STATUS_ALIASES: Record<string, TaskStatus> = {
  to_do: 'todo',
  open: 'todo',
  new: 'todo',
  planned: 'todo',
  inprogress: 'in_progress',
  doing: 'in_progress',
  wip: 'in_progress',
  started: 'in_progress',
  active: 'in_progress',
  review: 'in_review',
  inreview: 'in_review',
  reviewing: 'in_review',
  qa: 'in_review',
  finished: 'done',
  complete: 'done',
  completed: 'done',
  closed: 'done',
  shipped: 'done',
  icebox: 'backlog',
  later: 'backlog',
  someday: 'backlog',
  cancelled: 'canceled', // spelling: allow, people write the British spelling too
  dropped: 'canceled',
  wontfix: 'canceled',
  wont_fix: 'canceled',
  wont_do: 'canceled',
};
const PRIORITY_ALIASES: Record<string, TaskPriority> = {
  no_priority: 'none',
  p0: 'urgent',
  p1: 'high',
  p2: 'medium',
  p3: 'low',
  normal: 'medium',
};

/** The fields Otterflo reads from a task file, by the names the API gives them. */
export const TASK_FIELDS = ['id', 'title', 'status', 'priority', 'assignee', 'reviewer', 'startedBy', 'labels', 'due', 'design', 'parent', 'rank'] as const;
export type TaskField = (typeof TASK_FIELDS)[number];

/** Each field's key in the file. */
const KEY: Record<TaskField, string> = {
  id: 'id',
  title: 'title',
  status: 'status',
  priority: 'priority',
  assignee: 'assignee',
  reviewer: 'reviewer',
  startedBy: 'started_by',
  labels: 'labels',
  due: 'due',
  design: 'design',
  parent: 'parent',
  rank: 'rank',
};
/**
 * The keys in the order a task file lists them. `icon` (contracts/icons-and-design-links.md) comes
 * after `title`: it isn't a TaskField, since a value that isn't an icon reads as none and is
 * never an error.
 */
export const TASK_KEYS: readonly string[] = TASK_FIELDS.flatMap((field) => (field === 'title' ? [KEY[field], 'icon'] : [KEY[field]]));

/** How a field's line looks, for messages. */
const EXAMPLE: Record<TaskField, string> = {
  id: 'id: MKT-12',
  title: 'title: Draft launch emails',
  status: 'status: todo',
  priority: 'priority: high',
  assignee: 'assignee: user:<id>',
  reviewer: 'reviewer: user:<id>',
  startedBy: 'started_by: user:<id>',
  labels: 'labels: [email, launch]',
  due: 'due: 2026-12-04',
  design: 'design: /Marketing/Projects/Spring launch/Social posts',
  parent: 'parent: DEV-12',
  rank: 'rank: a0',
};

const STATUS_NAMES = 'Backlog, To do, In progress, In review, Done or Canceled';
const PRIORITY_NAMES = 'Urgent, High, Medium, Low or None';

/** The error for a file without the task's details Otterflo could find. */
export const NO_DETAILS =
  'Otterflo can\'t find this task\'s details (id, title, status) at the top of the file. ' +
  'Put them there between two lines of three dashes (---), one per line, such as "status: todo".';
/** The error for a task file that isn't text. */
export const NOT_TEXT = "This isn't a text file, so Otterflo can't read it as a task. Task files are Markdown text.";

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

const TASK_FILE_ID = /^[A-Za-z]{2,5}-[0-9]{1,9}/;

/**
 * "MKT-12 Draft launch emails.md" → { id: "MKT-12", title: "Draft launch emails" }: the ID, then
 * nothing or spaces and a title of one line. The rest is read without a regular expression that
 * could slow down on a long run of spaces.
 */
export function readTaskFileName(name: string): { id: string | null; title: string } {
  const stem = name.replace(/\.md$/i, '').trim();
  const id = TASK_FILE_ID.exec(stem)?.[0];
  const rest = id ? stem.slice(id.length) : '';
  const title = rest.trimStart();
  if (!id || (rest !== '' && title === rest) || /[\n\r\u2028\u2029]/.test(title)) return { id: null, title: stem };
  return { id: parseTaskId(id)!.id, title: title.trim() || stem };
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
  // A title that names a file ("Count words in Welcome.md") doesn't end the name in ".md.md".
  clean = trimNameEnd(clean);
  while (clean.toLowerCase().endsWith('.md')) clean = trimNameEnd(clean.slice(0, -3));
  return clean ? `${id} ${clean}.md` : `${id}.md`;
}

/** A name without the dots and spaces at its end, which some desktops drop or refuse. */
function trimNameEnd(name: string): string {
  let end = name.length;
  while (end > 0 && (name[end - 1] === '.' || name[end - 1] === ' ')) end--;
  return name.slice(0, end);
}

export interface TaskFields {
  /** The readable ID, "MKT-12"; null when the file has none. */
  id: string | null;
  title: string;
  /** Null when the file's status can't be read. */
  status: TaskStatus | null;
  priority: TaskPriority | null;
  /** "user:<id>" or "agent:<id>". */
  assignee: string | null;
  /** "user:<id>": who approves the task (a design request's reviewer). */
  reviewer: string | null;
  /** "user:<id>": who started the agent run on this task. */
  startedBy: string | null;
  labels: string[];
  /** YYYY-MM-DD. */
  due: string | null;
  /** The workspace path of the design's folder the task tracks. */
  design: string | null;
  /**
   * The task whose run started this one's agent ("DEV-12": contracts/agent-swarms.md, "Task").
   * Written only by start_helpers; a file edited by hand keeps what it says, and it grants nothing.
   */
  parent: string | null;
  rank: string | null;
  /** The item's icon (contracts/icons-and-design-links.md), as written; set only by people. */
  icon?: string | null;
}

export interface ParsedTaskFile extends TaskFields {
  /** The icon, or null when the file has none (or a value that isn't one). */
  icon: string | null;
  /** The Markdown after the front matter. */
  description: string;
  /** Why the file is not a valid task, in plain words, or null. The other fields hold what could be read. */
  error: string | null;
  /**
   * The file read only by recovering a slip: front matter that isn't valid YAML or lost a "---"
   * line, or a status or priority word Otterflo spells another way. What was recovered reads.
   */
  recovered: boolean;
  /** The fields that couldn't be read, in TASK_FIELDS order: `error` says why. */
  unreadable: TaskField[];
}

/** The description in a body: without the blank line after the front matter and trailing space. */
export function descriptionOf(body: string): string {
  // trimEnd, not /\s+$/: that regex is quadratic on a long run of spaces mid-text, and a task
  // file is anyone's input.
  return body.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}

const bodyFor = (description: string) => (description.trim() ? `\n${description.trimEnd()}\n` : '');

/** A value as a person wrote it, for a message. */
function shown(value: unknown): string {
  if (typeof value === 'string') return quoteLine(value);
  if (Array.isArray(value)) return quoteLine(value.map(shown).join(', '));
  if (value && typeof value === 'object') return quoteLine(JSON.stringify(value));
  return String(value);
}

/** A file Otterflo can't read at all (not text, or too large), with `error`: every field is unread. */
export function unreadableTask(fileName: string, error: string, description = ''): ParsedTaskFile {
  const fromName = readTaskFileName(fileName);
  return {
    id: fromName.id,
    title: fromName.title,
    status: null,
    priority: null,
    assignee: null,
    reviewer: null,
    startedBy: null,
    labels: [],
    due: null,
    design: null,
    parent: null,
    rank: null,
    icon: null,
    description,
    error,
    recovered: false,
    unreadable: [...TASK_FIELDS],
  };
}

/** "a, b", "[a, b" or "'a', b" as labels. */
function splitLabels(value: string): string[] {
  return value
    .trim()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(',')
    .map((label) => bareLabel(label.trim()))
    .filter(Boolean);
}

/** A label without quotes around it, matching or not. */
function bareLabel(value: string): string {
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length > 1) return value.slice(1, -1).trim();
  return value.replace(/^["']|["']$/g, '').trim();
}

interface TaskRead {
  parsed: ParsedTaskFile;
  front: ReturnType<typeof readFrontMatter>;
  /** Fields the front matter gives a value. */
  present: Set<TaskField>;
  /** Fields read by recognizing a word Otterflo spells another way (status, priority). */
  reworded: Set<TaskField>;
}

function readTask(text: string, fileName: string): TaskRead {
  const fromName = readTaskFileName(fileName);
  const front = readFrontMatter(text);
  const description = descriptionOf(front.parts.body);
  const present = new Set<TaskField>();
  const reworded = new Set<TaskField>();
  if (front.parts.yaml === null) return { parsed: unreadableTask(fileName, NO_DETAILS, description), front, present, reworded };

  const { data } = front;
  const problems = new Problems();
  const unreadable = new Set<TaskField>();
  const has = (field: TaskField) => {
    const value = data[KEY[field]];
    return typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null;
  };
  for (const field of TASK_FIELDS) if (has(field)) present.add(field);
  const cannot = (field: TaskField, message: string) => {
    problems.add(message);
    unreadable.add(field);
  };
  /** A line that isn't "key: value" but holds the field, when no other line gives it. */
  const stray = (field: TaskField): boolean => {
    const line = has(field) ? undefined : front.strays.find((s) => holdsKey(s, KEY[field]));
    if (line) cannot(field, `Otterflo can't read the line "${quoteLine(line)}". Put a colon after ${KEY[field]}, as in "${EXAMPLE[field]}".`);
    return !!line;
  };

  let id = fromName.id;
  if (has('id')) {
    const raw = readText(data.id);
    const parsed = raw ? parseTaskId(raw) : null;
    if (parsed) id = parsed.id;
    else cannot('id', `The id "${shown(data.id)}" isn't a task ID. Write it like MKT-12: the team's key, a dash and a number.`);
  } else if (!stray('id') && !id) {
    cannot('id', 'This task has no id. Add a line such as "id: MKT-12".');
  }

  let title = fromName.title;
  if (has('title')) {
    const raw = readText(data.title);
    if (raw) title = raw;
    else cannot('title', 'The title can\'t be read. Write it on one line, such as "title: Draft launch emails".');
  } else {
    stray('title');
  }

  let status: TaskStatus | null = DEFAULT_TASK_STATUS;
  if (has('status')) {
    const word = readWord(data.status, TASK_STATUSES, STATUS_ALIASES);
    status = word.value;
    if (!word.value) cannot('status', `The status "${shown(data.status)}" isn't one Otterflo knows. Pick ${STATUS_NAMES}.`);
    else if (word.recovered) reworded.add('status');
  } else if (stray('status')) {
    status = null;
  }

  let priority: TaskPriority | null = DEFAULT_TASK_PRIORITY;
  if (has('priority')) {
    const word = readWord(data.priority, TASK_PRIORITIES, PRIORITY_ALIASES);
    priority = word.value;
    if (!word.value) cannot('priority', `The priority "${shown(data.priority)}" isn't one Otterflo knows. Pick ${PRIORITY_NAMES}.`);
    else if (word.recovered) reworded.add('priority');
  } else if (stray('priority')) {
    priority = null;
  }

  let assignee: string | null = null;
  if (has('assignee')) {
    assignee = readRef(data.assignee, ['user', 'agent']);
    if (!assignee) {
      cannot(
        'assignee',
        `Otterflo can't tell who the assignee "${shown(data.assignee)}" is. ` +
          'Write user:<id> for a person or agent:<id> for an agent, or pick someone in Otterflo.',
      );
    }
  } else {
    stray('assignee');
  }

  let reviewer: string | null = null;
  if (has('reviewer')) {
    reviewer = readRef(data.reviewer, ['user']);
    if (!reviewer) {
      cannot('reviewer', `Otterflo can't tell who the reviewer "${shown(data.reviewer)}" is. Write user:<id> for a person, or pick someone in Otterflo.`);
    }
  } else {
    stray('reviewer');
  }

  let startedBy: string | null = null;
  if (has('startedBy')) {
    startedBy = readRef(data.started_by, ['user']);
    const message = `Otterflo can't tell who "started_by: ${shown(data.started_by)}" names. Write it as user:<id>, or remove the line.`;
    if (!startedBy) cannot('startedBy', message);
  } else {
    stray('startedBy');
  }

  let labels: string[] = [];
  if (has('labels')) {
    if (Array.isArray(data.labels)) labels = data.labels.map((label) => readText(label)).filter((label): label is string => !!label);
    else if (typeof data.labels === 'string') labels = splitLabels(data.labels);
    else cannot('labels', 'The labels can\'t be read. Write them as a list, such as "labels: [email, launch]".');
  } else {
    stray('labels');
  }
  labels = [...new Set(labels)];

  let due: string | null = null;
  if (has('due')) {
    if (isIsoDate(data.due)) due = data.due;
    else cannot('due', `The due date "${shown(data.due)}" isn't a date Otterflo can read. Write it like 2026-12-04.`);
  } else {
    stray('due');
  }

  let design: string | null = null;
  if (has('design')) {
    design = readDesignPath(data.design);
    if (!design) {
      cannot(
        'design',
        `"${shown(data.design)}" isn't the path of a design. Write it like /Marketing/Projects/Spring launch/Social posts, or remove the line.`,
      );
    }
  } else {
    stray('design');
  }

  let parent: string | null = null;
  if (has('parent')) {
    const raw = readText(data.parent);
    const parsed = raw ? parseTaskId(raw) : null;
    if (parsed) parent = parsed.id;
    else cannot('parent', `The parent "${shown(data.parent)}" isn't a task ID. Write it like DEV-12, or remove the line.`);
  } else {
    stray('parent');
  }

  let rank: string | null = null;
  if (has('rank')) {
    const raw = String(data.rank);
    if (isRank(raw)) rank = raw;
    else cannot('rank', `The rank "${shown(data.rank)}" isn't one Otterflo can use. Remove the line, then drag the task where you want it.`);
  } else {
    stray('rank');
  }

  // Never an error: a value that isn't an icon reads as none.
  const icon = readIcon(data.icon);

  return {
    parsed: {
      id,
      title,
      icon,
      status,
      priority,
      assignee,
      reviewer,
      startedBy,
      labels,
      due,
      design,
      parent,
      rank,
      description,
      error: problems.message,
      recovered: front.recovered || reworded.size > 0,
      unreadable: TASK_FIELDS.filter((field) => unreadable.has(field)),
    },
    front,
    present,
    reworded,
  };
}

/** Reads a task file, forgivingly. Never throws: problems are reported in `error`. */
export function parseTaskFile(text: string, fileName: string): ParsedTaskFile {
  return readTask(text, fileName).parsed;
}

function readRef(value: unknown, types: Array<'user' | 'agent'>): string | null {
  const ref = typeof value === 'string' ? parseRef(value) : null;
  return ref && types.includes(ref.type) ? `${ref.type}:${ref.id}` : null;
}

/** A new task file. */
export function renderTaskFile(fields: TaskFields & { id: string }, description = ''): string {
  return buildFrontMatterFile(
    [
      ['id', fields.id],
      ['title', fields.title],
      ['icon', fields.icon ?? null],
      ['status', fields.status ?? DEFAULT_TASK_STATUS],
      ['priority', fields.priority ?? DEFAULT_TASK_PRIORITY],
      ['assignee', fields.assignee],
      ['reviewer', fields.reviewer],
      ['started_by', fields.startedBy],
      ['labels', fields.labels.length ? fields.labels : null],
      ['due', fields.due],
      ['design', fields.design],
      ['parent', fields.parent],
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
  reviewer?: string | null;
  startedBy?: string | null;
  labels?: string[];
  due?: string | null;
  design?: string | null;
  parent?: string | null;
  rank?: string | null;
  /** People only (contracts/icons-and-design-links.md); null removes the line. */
  icon?: string | null;
  description?: string;
}

/** A field's value as the file holds it: no labels is no line. */
const fileValue = (field: TaskField, value: unknown) => (field === 'labels' && Array.isArray(value) && !value.length ? null : value);

const CHANGE_FIELDS = ['title', 'status', 'priority', 'assignee', 'reviewer', 'startedBy', 'labels', 'due', 'design', 'parent', 'rank'] as const;

/** Whether the changes change what the file says: a field it can't read always does. */
function changesAnything(parsed: ParsedTaskFile, changes: TaskChanges): boolean {
  const fieldChanges = CHANGE_FIELDS.some((field) => {
    const value = changes[field];
    if (value === undefined) return false;
    return parsed.unreadable.includes(field) || JSON.stringify(parsed[field] ?? null) !== JSON.stringify(value ?? null);
  });
  const iconChange = changes.icon !== undefined && (parsed.icon ?? null) !== (changes.icon ?? null);
  return fieldChanges || iconChange || (changes.description !== undefined && parsed.description !== changes.description.trimEnd());
}

/**
 * Applies changes to a task file's text. Only the changed front matter values are rewritten;
 * other keys (known or not), comments and the body stay exactly as they were, unless the
 * description itself changes. A status or priority Otterflo read from another word is written
 * its way too. Front matter that read only with recovery can't be edited in place, so it is
 * rewritten whole, cleanly, with every value Otterflo read (rebuildFrontMatter). Changes that
 * change nothing leave the file as it is.
 */
export function updateTaskFile(text: string, changes: TaskChanges, fileName = ''): string {
  const { parsed, front, present, reworded } = readTask(text, fileName);
  if (parsed.recovered && !changesAnything(parsed, changes)) return text;
  const values: Record<string, unknown> = {
    title: changes.title,
    icon: changes.icon,
    status: changes.status,
    priority: changes.priority,
    assignee: changes.assignee,
    reviewer: changes.reviewer,
    started_by: changes.startedBy,
    labels: changes.labels === undefined ? undefined : fileValue('labels', changes.labels),
    due: changes.due,
    design: changes.design,
    parent: changes.parent,
    rank: changes.rank,
  };
  const spelled = front.recovered ? [...present].filter((field) => !parsed.unreadable.includes(field)) : [...reworded];
  for (const field of spelled) if (values[KEY[field]] === undefined) values[KEY[field]] = fileValue(field, parsed[field]);
  let next = setFrontMatter(text, values, { order: TASK_KEYS });
  if (changes.description !== undefined) {
    const parts = splitFrontMatter(next);
    if (descriptionOf(parts.body) !== changes.description.trimEnd()) {
      next = joinFrontMatter({ ...parts, body: bodyFor(changes.description) });
    }
  }
  return next;
}

/**
 * A clean task file with `fields`, for a repair: the front matter rewritten whole, in Otterflo's
 * order, keeping keys Otterflo doesn't know (and lines it couldn't read, as comments). The text
 * after the front matter, or the whole file when it had none Otterflo could find, is kept as it is.
 */
export function repairTaskFile(text: string, fields: TaskFields & { id: string }): string {
  const values: Record<string, unknown> = {};
  for (const field of TASK_FIELDS) values[KEY[field]] = fileValue(field, fields[field]);
  return rebuildFrontMatter(readFrontMatter(text), values, TASK_KEYS);
}
