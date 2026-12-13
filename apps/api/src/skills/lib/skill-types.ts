// Skills as the index holds them, and the limits (contracts/skills.md, "Discovery and the index",
// "Limits"). Framework-free.

export const SKILL_SCOPES = ['workspace', 'team', 'project', 'personal'] as const;
export type SkillScope = (typeof SKILL_SCOPES)[number];

export const SKILL_STATES = ['off', 'held'] as const;
export type SkillStateValue = (typeof SKILL_STATES)[number];

export const SKILL_SOURCE_KINDS = ['person', 'agent', 'import'] as const;
export type SkillSourceKind = (typeof SKILL_SOURCE_KINDS)[number];

export const SKILL_USE_VIAS = ['native', 'mcp'] as const;
export type SkillUseVia = (typeof SKILL_USE_VIAS)[number];

export const SKILL_MODES = ['auto', 'ask'] as const;
export type SkillMode = (typeof SKILL_MODES)[number];

/** The limits (contracts/skills.md, "Limits"). */
export const SKILL_LIMITS = {
  /** Files in a skill besides SKILL.md. */
  files: 50,
  /** Folders deep inside the skill's folder. */
  depth: 3,
  /** Every file of a skill together. */
  bytes: 5 * 1024 * 1024,
  /** Skills indexed per teamspace with its projects. */
  perTeam: 200,
  /** Personal skills per person, and the workspace's own. */
  perPerson: 50,
  perWorkspace: 50,
  /** The workspace's own skills: every file of one together. */
  workspaceSkillBytes: 1024 * 1024,
  /** Skills materialized per run. */
  materialized: 60,
  /** A materialized skill's files inline in a run's context, and a run's in all (contracts/skills.md, "In a sandbox"). */
  inlinePerSkill: 512 * 1024,
  inlinePerRun: 4 * 1024 * 1024,
  /** A file a run adds or replaces with save_skill. */
  savedFile: 256 * 1024,
  /** The list at start (contracts/skills.md, "The list"): 1,000 tokens, counted as characters ÷ 4. */
  listChars: 4_000,
  listSkills: 30,
  /** A description in the list. */
  listLine: 200,
} as const;

/** A file of a skill, as the index lists it: by its path inside the skill's folder. */
export interface IndexedSkillFile {
  path: string;
  nodeId: string | null;
  version: number | null;
  size: number;
}

/** A row of `skills`, as the reader returns it. */
export interface SkillRow {
  id: string;
  workspaceId: string;
  skillNodeId: string | null;
  rootId: string | null;
  scope: SkillScope;
  teamId: string | null;
  teamName: string | null;
  projectId: string | null;
  projectName: string | null;
  userId: string | null;
  /** The folder's workspace path: `/Fernway/Skills/Launch email`, `/Skills/Client kickoff` for the workspace's. */
  path: string;
  title: string;
  name: string;
  writtenName: string | null;
  description: string | null;
  whenToUse: string | null;
  listed: boolean;
  frontMatter: Record<string, unknown>;
  droppedKeys: string[];
  files: IndexedSkillFile[];
  bytes: number;
  version: number;
  problem: string | null;
  updatedAt: Date;
  updatedBy: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null;
  /** `on` unless a person turned it off or the scan holds it. */
  state: 'on' | SkillStateValue;
}

/** Where a skill lives, as the list and the Guide say it: "Fernway", "Hearth & Co. · Holiday drop", "Just for you", the workspace's name. */
export function whereOf(skill: Pick<SkillRow, 'scope' | 'teamName' | 'projectName'>, workspaceName: string): string {
  if (skill.scope === 'workspace') return workspaceName;
  if (skill.scope === 'personal') return 'Just for you';
  if (skill.scope === 'project') return [skill.teamName ?? 'A team folder', skill.projectName ?? 'a project'].join(' · ');
  return skill.teamName ?? 'A team folder';
}

/** The workspace path the workspace's own skills are shown at (contracts/skills.md, "The workspace's skills"). */
export const WORKSPACE_SKILLS_FOLDER = '/Skills';
