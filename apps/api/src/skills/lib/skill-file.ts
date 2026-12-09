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
  const keys = read.keys.length ? read.keys : Object.keys(data);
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

/**
 * The SKILL.md an agent reads (contracts/skills.md, "In a materialized copy"): `name` is the
 * materialized name, `title` and the keys agents don't get are left out, everything else as
 * written. `notes` go after the front matter: where the skill lives, and files too large to copy.
 */
export function materializedSkillFile(content: string, name: string, notes: string[] = []): string {
  const cleared: Record<string, unknown> = { name, title: null };
  for (const key of DROPPED_KEYS) cleared[key] = null;
  let out = setFrontMatter(content, cleared, { unopened: NO_UNOPENED, order: ['name', 'description'] });
  if (notes.length) {
    const read = readFrontMatter(out, { unopened: NO_UNOPENED });
    const head = out.slice(0, out.length - read.parts.body.length);
    const comment = `<!-- ${notes.map((note) => note.replace(/--/g, '-').replace(/\r?\n/g, ' ')).join(' ')} -->\n`;
    out = `${head}${comment}${read.parts.body.startsWith('\n') ? '' : '\n'}${read.parts.body}`;
  }
  return out;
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
