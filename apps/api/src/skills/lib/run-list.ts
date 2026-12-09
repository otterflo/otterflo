// What a run gets at its start (contracts/skills.md, "Run start"): its skills ranked, the names
// they are given in the run (the nearer scope wins a shared name), and the list in AGENTS.md and
// the built-in agent's guide, within its budget. Framework-free.
import { MAX_NAME, nameFrom } from './names.js';
import { triggerText } from './skill-file.js';
import { SKILL_LIMITS, type SkillScope } from './skill-types.js';

/** A skill a run may get, with what ranking needs. */
export interface RunCandidate {
  id: string;
  name: string;
  title: string;
  scope: SkillScope;
  teamId: string | null;
  projectId: string | null;
  /** "Fernway", "Hearth & Co. · Holiday drop", "Just for you", the workspace's name. */
  where: string;
  description: string | null;
  whenToUse: string | null;
  listed: boolean;
  /** `ts_rank_cd` against the run's words (0 when none match). */
  match: number;
  /** Uses in the last 30 days in the skill's scope. */
  uses: number;
}

export interface RankedSkill extends RunCandidate {
  score: number;
}

/** `place`: the task's own project first, then projects, personal, teamspace, workspace. */
export function placeWeight(candidate: Pick<RunCandidate, 'scope' | 'projectId'>, ownProjectId: string | null): number {
  if (candidate.scope === 'project') return ownProjectId && candidate.projectId === ownProjectId ? 1 : 0.95;
  if (candidate.scope === 'personal') return 0.8;
  if (candidate.scope === 'team') return 0.6;
  return 0.4;
}

/** `score = 0.5 × match + 0.3 × used + 0.2 × place`, best first; ties by title. */
export function rankSkills(candidates: readonly RunCandidate[], ownProjectId: string | null = null): RankedSkill[] {
  const bestMatch = Math.max(0, ...candidates.map((c) => c.match));
  const mostUsed = Math.max(0, ...candidates.map((c) => Math.log1p(c.uses)));
  return candidates
    .map((c) => ({
      ...c,
      score: 0.5 * (bestMatch > 0 ? c.match / bestMatch : 0) + 0.3 * (mostUsed > 0 ? Math.log1p(c.uses) / mostUsed : 0) + 0.2 * placeWeight(c, ownProjectId),
    }))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** How near a scope is: a nearer one wins a shared name. */
const NEARNESS: Record<SkillScope, number> = { personal: 0, project: 1, team: 2, workspace: 3 };

/** Whether `near` shadows `far` (contracts/skills.md, "Materialized names"): one's place is inside the other's reach. */
export function shadows(near: Pick<RunCandidate, 'scope' | 'teamId'>, far: Pick<RunCandidate, 'scope' | 'teamId'>): boolean {
  if (near.scope === 'personal') return far.scope !== 'personal';
  if (far.scope === 'workspace') return near.scope !== 'workspace';
  return near.scope === 'project' && far.scope === 'team' && near.teamId !== null && near.teamId === far.teamId;
}

export interface GivenName {
  id: string;
  /** The name the run gives it: its folder in the agent's skills folder, and `use_skill`'s. */
  given: string;
  /** The skill whose name it would have had, when a nearer one took it: not materialized. */
  shadowedBy: string | null;
}

/**
 * The names a run gives its skills, `ranked` best first. The nearer scope wins a name it shares
 * with a skill in its reach; siblings (neither inside the other) keep it by rank, the others get
 * their place after it (`launch-email-hearth-co`), and a number when even that is taken.
 */
export function givenNames(ranked: readonly RankedSkill[]): GivenName[] {
  const byName = new Map<string, RankedSkill[]>();
  for (const skill of ranked) byName.set(skill.name, [...(byName.get(skill.name) ?? []), skill]);
  const out = new Map<string, GivenName>();
  const taken = new Set<string>();
  // Names no skill shares are given first, so a suffixed name never takes one of them.
  for (const [name, group] of byName) if (group.length === 1) taken.add(name);
  for (const [name, group] of byName) {
    if (group.length === 1) {
      out.set(group[0]!.id, { id: group[0]!.id, given: name, shadowedBy: null });
      continue;
    }
    const standing = group.filter((skill) => !group.some((other) => other !== skill && shadows(other, skill)));
    for (const skill of group) {
      if (standing.includes(skill)) continue;
      const by = [...standing].sort((a, b) => NEARNESS[a.scope] - NEARNESS[b.scope])[0] ?? group[0]!;
      out.set(skill.id, { id: skill.id, given: name, shadowedBy: by.id });
    }
    // Siblings: the best ranked keeps the name (group is in rank order).
    standing.forEach((skill, i) => {
      if (i === 0) {
        taken.add(name);
        out.set(skill.id, { id: skill.id, given: name, shadowedBy: null });
        return;
      }
      const place = nameFrom(skill.where.replace(/ · /g, ' '));
      const base = `${name}-${place}`.slice(0, MAX_NAME).replace(/-+$/, '');
      let given = base;
      for (let n = 2; taken.has(given); n++) given = `${base.slice(0, MAX_NAME - String(n).length - 1).replace(/-+$/, '')}-${n}`;
      taken.add(given);
      out.set(skill.id, { id: skill.id, given, shadowedBy: null });
    });
  }
  return ranked.map((skill) => out.get(skill.id)!);
}

/** The prefix a shadowed skill is reached by: `workspace/launch-email`, `hearth-co/launch-email`. */
export function placeKey(skill: Pick<RunCandidate, 'scope' | 'where'>): string {
  if (skill.scope === 'workspace') return 'workspace';
  if (skill.scope === 'personal') return 'mine';
  return nameFrom(skill.where.replace(/ · /g, ' '));
}

export const LIST_INTRO =
  'Skills are how this workspace does particular jobs. When a task matches one, load it before you start (use_skill, or your own Skill tool), follow it, and say which you used.';

/** One line of the list: its name, where, and the description with `when_to_use`, cut to 200 characters. */
export function listLine(skill: { given: string; where: string; description: string | null; whenToUse: string | null }): string {
  const trigger = triggerText(skill).replace(/\s+/g, ' ').trim();
  const cut = trigger.length > SKILL_LIMITS.listLine ? `${trigger.slice(0, SKILL_LIMITS.listLine - 1).trimEnd()}…` : trigger;
  return `- ${skill.given} · ${skill.where} · ${cut}`;
}

export interface ListInput {
  /** The run's listed skills (with a description, not `disable-model-invocation`), best first, with their given names. */
  skills: ReadonlyArray<{ given: string; where: string; description: string | null; whenToUse: string | null }>;
  /** Skills the run gets in all, listed or not (for "N more"). */
  total: number;
  /** The agent reads skills from its own folder (Claude Code, OpenCode, Codex): one line instead of the list. */
  native: boolean;
  /** How many were copied into its folder, and from where, for the one line. */
  materialized?: { count: number; from: string[] };
  /** save_skill is offered, and agents may offer to save a chat as a skill. */
  making?: { save: boolean; offer: boolean };
  /** The list's budget in characters (SKILLS_LIST_TOKENS × 4); default 4,000. */
  listChars?: number;
}

/** The section's body for agents that make skills (phase 2), or null. */
function makingLines(making: ListInput['making']): string[] {
  if (!making?.save) return [];
  const lines = ['To make or improve a skill, use save_skill (it saves at once, with Undo for its person); to delete one, delete_skill.'];
  if (making.offer) {
    lines.push(
      'When you notice a kind of job you have done before (the third time in a month), you may offer at the end of your answer to save how it was done as a skill, with ask_person and the choices "Save as a skill" and "Not now".',
    );
  }
  return lines;
}

/**
 * The `## Skills` section of AGENTS.md and the guide, within 1,000 tokens and 30 skills; null
 * when the run gets no skills. Agents that read skills natively get one line instead.
 */
export function skillsSection(input: ListInput): string | null {
  if (!input.total) return null;
  const making = makingLines(input.making);
  if (input.native) {
    const count = input.materialized?.count ?? input.total;
    const from = input.materialized?.from ?? [];
    const places = from.length ? `, from ${joinAnd(from)}` : '';
    const rest = input.total > count ? ` ${input.total - count} more: list_skills finds them.` : '';
    return [`## Skills`, '', `This workspace's skills are in your skills folder (${count}${places}). Use them when a task matches; say which you used.${rest}`, ...(making.length ? ['', ...making] : [])].join('\n');
  }
  const head = ['## Skills', '', LIST_INTRO, ''];
  const tail = making.length ? ['', ...making] : [];
  let used = head.join('\n').length + tail.join('\n').length + 60;
  const lines: string[] = [];
  for (const skill of input.skills) {
    if (lines.length >= SKILL_LIMITS.listSkills) break;
    const line = listLine(skill);
    if (used + line.length + 1 > (input.listChars ?? SKILL_LIMITS.listChars)) break;
    lines.push(line);
    used += line.length + 1;
  }
  const more = input.total - lines.length;
  const body = [...head, ...(lines.length ? lines : ['(none listed here)']), ...(more > 0 ? ['', `${more} more: list_skills finds them.`] : []), ...tail];
  return body.join('\n');
}

const joinAnd = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
