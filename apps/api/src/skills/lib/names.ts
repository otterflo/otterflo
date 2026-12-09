// Skill names (contracts/skills.md, "Names"): the id agents call a skill by, in the form Claude
// Code and the Agent Skills standard expect, so a SKILL.md works unchanged in any agent that reads
// skills. The title people see is the folder's name. Framework-free.

/** 1 to 64 lower-case letters, digits and single hyphens, no hyphen at either end. */
export const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_NAME = 64;
/** What a name made from nothing becomes. */
export const FALLBACK_NAME = 'skill';

/** Names Claude Code keeps for itself: Otterflo never gives a skill one. */
export const isReservedName = (name: string): boolean => name === 'synced' || name.startsWith('anthropic-skills');

/** Whether a name is a skill id as agents expect it. */
export function isSkillName(name: string): boolean {
  return name.length > 0 && name.length <= MAX_NAME && NAME_PATTERN.test(name);
}

/** Text cut to `max` characters at a hyphen, when it has one in reach. */
function cutAtHyphen(name: string, max: number): string {
  if (name.length <= max) return name;
  const cut = name.slice(0, max);
  const at = cut.lastIndexOf('-');
  return (at > 0 ? cut.slice(0, at) : cut).replace(/-+$/, '');
}

/**
 * A name made from a title or a name people wrote: letters lose their accents, letters and
 * digits are kept in lower case, every run of anything else becomes one hyphen, hyphens at the
 * ends go, and it is cut to 64 characters at a hyphen. `Launch email` → `launch-email`,
 * `Hearth & Co. holiday email` → `hearth-co-holiday-email`. Nothing left: `skill`. A name Claude
 * Code keeps for itself gets `skill-` in front.
 */
export function nameFrom(text: string): string {
  const plain = text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  let name = cutAtHyphen(plain, MAX_NAME) || FALLBACK_NAME;
  if (isReservedName(name)) name = cutAtHyphen(`skill-${name}`, MAX_NAME);
  return name;
}

/**
 * `base`, or `base-2`, `base-3`… when another skill in the same place has it (`taken`, compared
 * as given). The base is cut to leave room for the number.
 */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const name = `${cutAtHyphen(base, MAX_NAME - suffix.length)}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

/** The id agents get for a skill: the name as written when it is one, else made from it, else from the folder's name. */
export function agentName(written: string | null, folderName: string): { name: string; problem: 'missing' | 'not_an_id' | null } {
  const given = written?.trim() ?? '';
  if (!given) return { name: nameFrom(folderName), problem: 'missing' };
  if (isSkillName(given) && !isReservedName(given)) return { name: given, problem: null };
  return { name: nameFrom(given), problem: 'not_an_id' };
}
