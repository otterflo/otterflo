// The SKILL.md file (contracts/skills.md, "SKILL.md"): Markdown with YAML front matter, in the
// format Claude Code and the Agent Skills standard use. Reading is forgiving, as task files' is:
// front matter that isn't valid YAML is read line by line, a missing closing "---" ends at the
// first blank line, and a file with no front matter is a skill whose instructions are the whole
// file. Otterflo writes only `name` and `description`, in place, keeping every other key and the
// body's bytes. Framework-free.
import { readFrontMatter, setFrontMatter, buildFrontMatterFile } from '../../tasks/lib/front-matter.js';
import { agentName } from './names.js';

/** The marker file: a folder holding one is a skill. */
export const SKILL_FILE = 'SKILL.md';
/** Whether a file name is the marker's, in any letter case. */
export const isSkillFileName = (name: string): boolean => name.toLowerCase() === 'skill.md';

/** SKILL.md past this is read to here, and the skill page says so. */
export const MAX_SKILL_MD_BYTES = 64 * 1024;
/** The description's limit (the standard's). */
export const MAX_DESCRIPTION = 1024;

/**
 * Keys left out of every copy an agent reads, kept in the file (contracts/skills.md, "SKILL.md",
 * "Decided" R9): tools without the run's Ask, commands outside the steps people see, another
 * model or effort, subagents.
 */
export const DROPPED_KEYS = ['allowed-tools', 'hooks', 'shell', 'model', 'effort', 'context', 'agent', 'background'] as const;
/** Keys shown on the skill page. */
export const SHOWN_KEYS = ['license', 'compatibility', 'metadata'] as const;
/**
 * Keys a copy an agent reads keeps, as the file has them (contracts/skills.md, "SKILL.md"): they
 * describe the skill or only narrow what the agent does. Every other key is left out of the copy:
 * the ones that would grant something (DROPPED_KEYS), `title`, and any this server doesn't know.
 */
export const COPIED_KEYS = [
  'description',
  'when_to_use',
  'disable-model-invocation',
  'user-invocable',
  'argument-hint',
  'arguments',
  'paths',
  'disallowed-tools',
  'license',
  'compatibility',
  'metadata',
] as const;

export interface ParsedSkill {
  /** The front matter as read (empty without one). */
  frontMatter: Record<string, unknown>;
  /** The `name` as the file has it, or null. */
  writtenName: string | null;
  /** The id agents get: the written name when it is one, else made from it or the folder's name. */
  name: string;
  /** Why `name` isn't the file's own: it has none, or it isn't an id. */
  nameProblem: 'missing' | 'not_an_id' | null;
  /** What people see: `title`, `metadata.title`, else the folder's name. */
  title: string;
  /** "Use this when…", or null: then it is never listed. */
  description: string | null;
  whenToUse: string | null;
  /** False for `disable-model-invocation: true`: agents use it only when a person names it. */
  listed: boolean;
  /** The front matter keys agents don't get, in file order. */
  droppedKeys: string[];
  /** The body: the instructions. */
  instructions: string;
  /** The front matter read only with recovery. */
  recovered: boolean;
}

const text = (value: unknown): string | null => {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
};

const NO_UNOPENED = () => false;

/** Reads a SKILL.md. Never throws. `folderName` is the skill folder's name. */
export function parseSkillFile(content: string, folderName: string): ParsedSkill {
  const read = readFrontMatter(content, { unopened: NO_UNOPENED });
  const data = read.data;
  const metadata = data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? (data.metadata as Record<string, unknown>) : null;
  const writtenName = text(data.name);
  const named = agentName(writtenName, folderName);
  const description = text(data.description);
  // Every key the front matter has as read, an alias's or a merge key's (`<<`) included, in file order.
  const merged = (Array.isArray(data['<<']) ? data['<<'] : [data['<<']]).flatMap((value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []));
  const keys = [...new Set([...read.keys, ...Object.keys(data), ...merged])];
  return {
    frontMatter: { ...data },
    writtenName,
    name: named.name,
    nameProblem: named.problem,
    title: text(data.title) ?? text(metadata?.title) ?? folderName,
    description: description ? description.slice(0, MAX_DESCRIPTION) : null,
    whenToUse: text(data.when_to_use),
    listed: !(data['disable-model-invocation'] === true || text(data['disable-model-invocation'])?.toLowerCase() === 'true'),
    droppedKeys: keys.filter((key) => (DROPPED_KEYS as readonly string[]).includes(key)),
    instructions: read.parts.body.replace(/^\r?\n/, ''),
    recovered: read.recovered,
  };
}

/** The line a run's agent is given for a skill: the description, with `when_to_use` joined, as Claude Code does. */
export function triggerText(skill: { description: string | null; whenToUse: string | null }): string {
  return [skill.description, skill.whenToUse].filter((part): part is string => !!part?.trim()).join(' ');
}

type PlainValue = string | number | boolean;
const isPlainValue = (value: unknown): value is PlainValue =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

/** A kept key's value as a copy writes it: a plain value, a list of them, or for `metadata` a map of them. Anything else is left out. */
function copiedValue(key: string, value: unknown): unknown {
  if (isPlainValue(value)) return value;
  if (Array.isArray(value)) return value.length && value.every(isPlainValue) ? value : undefined;
  if (key === 'metadata' && value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([field, item]) => /^[A-Za-z0-9_.-]{1,64}$/.test(field) && isPlainValue(item));
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return undefined;
}

/**
 * The SKILL.md an agent reads (contracts/skills.md, "In a materialized copy"): `name` is the
 * materialized name, then the kept keys (COPIED_KEYS) with the values the file gives them, then
 * the body as written. `notes` go after the front matter: where the skill lives, and files too
 * large to copy.
 *
 * The front matter is written fresh from the values read, never from the file's own YAML text, so
 * no alias, merge key (`<<`), tag, complex or quoted key, flow mapping or second block can carry a
 * left-out key (`allowed-tools`, `hooks`, …) into the copy (security review 2026-12-08).
 */
export function materializedSkillFile(content: string, name: string, notes: string[] = []): string {
  const read = readFrontMatter(content, { unopened: NO_UNOPENED });
  const fields: Array<[string, unknown]> = [['name', name]];
  for (const key of COPIED_KEYS) {
    const value = copiedValue(key, read.data[key]);
    if (value !== undefined) fields.push([key, value]);
  }
  const body = read.parts.body;
  if (!notes.length) return buildFrontMatterFile(fields, body);
  const comment = `<!-- ${notes.map((note) => note.replace(/--/g, '-').replace(/\r?\n/g, ' ')).join(' ')} -->\n`;
  return buildFrontMatterFile(fields, `${comment}${body.startsWith('\n') ? '' : '\n'}${body}`);
}

/** A new SKILL.md: `name` and `description`, then the instructions. */
export function newSkillFile(input: { name: string; description: string; instructions: string; title?: string | null }): string {
  const body = input.instructions.trim() ? `\n${input.instructions.trim()}\n` : '\n';
  return buildFrontMatterFile(
    [
      ['name', input.name],
      ['description', input.description.trim()],
      ['title', input.title ?? null],
    ],
    body,
  );
}

/**
 * A SKILL.md with some of what Otterflo writes changed: `name` and `description` in place in the
 * front matter (every other key kept), the body replaced when `instructions` is given. Otherwise
 * the bytes stay as they were.
 */
export function editSkillFile(content: string, changes: { name?: string; description?: string; title?: string | null; instructions?: string }): string {
  const keys: Record<string, unknown> = {};
  if (changes.name !== undefined) keys.name = changes.name;
  if (changes.description !== undefined) keys.description = changes.description.trim();
  if (changes.title !== undefined) keys.title = changes.title;
  let out = Object.keys(keys).length ? setFrontMatter(content, keys, { unopened: NO_UNOPENED, order: ['name', 'description'] }) : content;
  if (changes.instructions !== undefined) {
    const read = readFrontMatter(out, { unopened: NO_UNOPENED });
    const head = out.slice(0, out.length - read.parts.body.length);
    const body = changes.instructions.trim() ? `${changes.instructions.trim()}\n` : '';
    out = read.parts.yaml === null ? body : `${head}\n${body}`;
  }
  return out;
}

/**
 * Applies `patch` to the body (each `find` must be there exactly once, in order), as
 * update_instructions patches. Returns the new body, or why it can't.
 */
export function patchInstructions(body: string, patch: ReadonlyArray<{ find: string; replace: string }>): { body: string } | { error: string } {
  let out = body;
  for (const [i, { find, replace }] of patch.entries()) {
    const first = out.indexOf(find);
    if (first === -1) return { error: `Patch ${i + 1}: its find text isn't in the skill's instructions. Read the skill again with use_skill.` };
    if (out.indexOf(find, first + find.length) !== -1) return { error: `Patch ${i + 1}: its find text is in the instructions more than once. Make it longer, so it matches once.` };
    out = out.slice(0, first) + replace + out.slice(first + find.length);
  }
  return { body: out };
}

/** File names a skill's own files never take: files Otterflo or agents read as more than a skill's file. */
const RESERVED_FILE_NAMES = new Set(['skill.md', 'memory.md', 'project.md', 'agents.md', 'claude.md', 'design.json', '.mcp.json']);
/**
 * Folders a skill's files are never in: agents' own (the Mac app asks before an agent edits one, in
 * crates/otterflo-save-rules, `AGENT_FOLDERS`), Otterflo's and git's.
 */
export const RESERVED_FOLDER_NAMES = new Set(['.claude', '.agents', '.opencode', '.codex', '.otterflo', '.git']);

/**
 * Whether a path inside a skill's folder is one save_skill never writes (security review
 * 2026-12-08): a second SKILL.md, a MEMORY.md or project.md (what Otterflo remembers, and the
 * project marker that makes a MEMORY.md one), instructions (AGENTS.md, CLAUDE.md) that agents load
 * for the folder, a design's manifest, an MCP server list, or anything in an agent's own folder.
 */
export function isReservedSkillFile(path: string): boolean {
  const segments = path.split('/').filter(Boolean);
  if (!segments.length) return false;
  return RESERVED_FILE_NAMES.has(segments.at(-1)!.toLowerCase()) || segments.some((segment) => RESERVED_FOLDER_NAMES.has(segment.toLowerCase()));
}
