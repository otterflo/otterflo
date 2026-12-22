/*
 * Skills as the product API answers them (contracts/skills.md, "REST"): a folder holding a
 * SKILL.md, its scope from where it lives, its state, source and scan, its uses, the changes
 * agents and imports made, imports, and settings. Field names follow the contract exactly.
 */

export type SkillScope = "workspace" | "team" | "project" | "personal";

export interface Named {
  id: string;
  name: string;
}

/** `off`: a person turned it off; `held`: the scan holds it until a person looks. */
export type SkillState = "on" | "off" | "held";

export interface SkillAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

export interface SkillImportedFrom {
  /** `catalog`: added from Otterflo's verified skills (contracts/skills-catalog.md). */
  kind: "github" | "upload" | "catalog";
  repo?: string | null;
  path?: string | null;
  ref?: string | null;
  sha?: string | null;
  fileName?: string | null;
  url?: string | null;
}

export interface SkillSource {
  kind: "person" | "agent" | "import";
  by: SkillAuthor | null;
  importedFrom: SkillImportedFrom | null;
  /** "Copied from Launch email". */
  copiedFrom?: string | null;
  /** When it was made or imported. */
  at?: string | null;
}

export interface SkillFinding {
  /** `secret`, `hidden_text`, `fetch_and_run`, `encoded_blob`, `agent_controls`, `network`, `outside_folder`, `dropped_key`, `changed_after_outside`. */
  check: string;
  severity: "held" | "warned" | "noted";
  /** In plain words: "It asks the agent to send data to an address." */
  message: string;
  /** The file and line it was found at, when there is one. */
  path?: string | null;
  line?: number | null;
}

export interface SkillScan {
  status: "passed" | "warned" | "held";
  findings: SkillFinding[];
  at: string;
}

export interface SkillFile {
  path: string;
  size: number;
  /** The file's node, to open it in Files (absent for the workspace's own skills). */
  nodeId?: string | null;
}

export interface Skill {
  id: string;
  title: string;
  name: string;
  description: string | null;
  scope: SkillScope;
  team: Named | null;
  project: Named | null;
  path: string;
  state: SkillState;
  listed: boolean;
  files: SkillFile[];
  droppedKeys: string[];
  source: SkillSource;
  scan: SkillScan;
  usedTimes: number;
  /** Uses in the last 7 days (contracts/skills-catalog.md); absent from an older server. */
  weekUses?: number;
  lastUsedAt: string | null;
  /** Set when it was added from the verified skills: `verified` while it is unchanged since the copy. */
  catalog?: SkillCatalogRef | null;
  version: number;
  updatedAt: string;
  updatedBy: SkillAuthor | null;
  url: string;
  canEdit: boolean;
  /** `too_large`, `unreadable`, `name_invalid`, `files_over_limit`, … with words for people. */
  problem: string | null;
}

/** `GET …/skills/:id`: the skill with its body, its front matter as read, and the scan's findings. */
export interface SkillDetail extends Skill {
  instructions: string;
  frontMatter: Record<string, unknown>;
  findings: SkillFinding[];
}

export interface SkillPart {
  scope: SkillScope;
  team: Named | null;
  project: Named | null;
  skills: Skill[];
}

export interface SkillUse {
  at: string;
  person: { userId: string; name: string } | null;
  agent: { id: string; name: string } | null;
  via: "native" | "mcp";
  /** Null for a run the caller can't open ("A run you can't open"). */
  run: { id: string; kind: "chat" | "task"; chatId: string | null; taskId: string | null; status: string; title?: string | null } | null;
}

/** A row of Recently changed. */
export interface SkillChange {
  skill: Skill;
  change: "made" | "improved" | "imported";
  by: SkillAuthor | null;
  reason: string | null;
  at: string;
  canUndo: boolean;
  /** The version before the change: Undo restores it. */
  previousVersion?: number | null;
}

export type SkillMode = "auto" | "ask";

export interface SkillSettings {
  agentsSave: boolean;
  offerToSave: boolean;
  imports: { github: boolean; upload: boolean };
  workspaceMode: SkillMode;
  teams: { teamId: string; name?: string; mode: SkillMode }[];
}

export type SkillSettingsPatch = Partial<Omit<SkillSettings, "teams">> & { teams?: { teamId: string; mode: SkillMode }[] };

export interface SkillTarget {
  scope: SkillScope;
  teamId?: string;
  projectId?: string;
}

export interface NewSkillInput extends SkillTarget {
  title: string;
  description: string;
  instructions: string;
  files?: { path: string; content: string }[];
}

export interface SkillPatch {
  title?: string;
  description?: string;
  instructions?: string;
  baseVersion: number;
}

export interface SkillImport {
  status: "running" | "done" | "failed";
  skills: Skill[];
  held: number;
  errors: string[];
}

/** One version of a skill's SKILL.md, with who made it and why (the skill page's History). */
export interface SkillVersion {
  version: number;
  at: string;
  by: SkillAuthor | null;
  reason: string | null;
}

/**
 * A line in a chat or a task's activity ("In chats and tasks"): a skill an agent saved or
 * improved there. The contract names the lines but not how they're served; this is the line's
 * row, as the skill changes log (`skill_changes`) keeps it.
 */
export interface SkillNote {
  id: string;
  at: string;
  action: "saved" | "improved" | "saved_for_person";
  skill: Pick<Skill, "id" | "title" | "name" | "scope" | "team" | "project" | "url">;
  /** "added "check image alt text"". */
  reason: string | null;
  runId: string | null;
  /** The version before: Undo restores it (a new skill's Undo deletes it). */
  previousVersion: number | null;
  /** For `saved_for_person`: the place it would have gone to. */
  shareTo?: { scope: Exclude<SkillScope, "personal">; team?: Named | null; project?: Named | null } | null;
  undone: boolean;
  canUndo: boolean;
}

// Verified skills (contracts/skills-catalog.md) ------------------------------------------------

/** The verified skills' categories, as the catalog writes them. */
export type SkillCategory = "sales" | "marketing" | "writing" | "research" | "engineering" | "support" | "design" | "finance" | "operations" | "data";

/** A skill's link to the verified skill it was copied from. */
export interface SkillCatalogRef {
  id: string;
  title: string;
  category: string;
  version: string;
  /** Unchanged since the copy: still Otterflo's, "Verified". After an edit it is the workspace's own, "Custom". */
  verified: boolean;
}

/** One verified skill on its card (`GET …/skills/catalog`). */
export interface CatalogSkill {
  id: string;
  title: string;
  category: string;
  summary: string;
  /** Plugin provider ids it works with, or `lookups` for the built-in lookups. */
  worksWith: string[];
  updatedAt: string;
  /** A copy of it the caller can open, or null. */
  added: string | null;
}

export interface SkillCatalog {
  version: string;
  /** Otterflo Cloud's list, or the copy this release ships with. */
  source: "cloud" | "bundled";
  skills: CatalogSkill[];
}
