/*
 * Memory as the product API answers it (contracts/memory.md, "REST", "Shapes"): one fact per line
 * of a MEMORY.md file, the files as parts, Ask first's suggestions, what was saved lately, the
 * forgotten ones, settings, and the chat lines. Field names follow the contract exactly; the API
 * keeps `team` and `teamId` where screens say "teamspace".
 */

export type MemoryScope = "workspace" | "team" | "project" | "personal";

/** How someone likes work done; a state of things; a dated plan; a choice made; something that recurs. */
export type MemoryKind = "preference" | "fact" | "date" | "decision" | "routine";

export type MemorySourceType = "chat" | "run" | "task" | "comment" | "file" | "person";

/**
 * Where a memory was learned ("Sources"). A reader who can't open it gets only `{ type, open:
 * false }`: no title, id or link.
 */
export interface MemorySource {
  type: MemorySourceType;
  id?: string;
  title?: string;
  url?: string;
  open: boolean;
}

export interface Named {
  id: string;
  name: string;
}

/** Who added the line: a person, or "Otterflo for Alex Morgan" (`agent` set). */
export interface MemoryAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

export interface Memory {
  id: string;
  text: string;
  kind: MemoryKind;
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  path: string;
  section: "current" | "past";
  /** `YYYY-MM-DD`. */
  since: string;
  /** `YYYY-MM-DD`, Past only. */
  until: string | null;
  /** Null for a line a person typed by hand without one. */
  source: MemorySource | null;
  /** The people who added, approved, shared or edited it (`user:<id>` resolved to people). */
  confirmedBy: { userId: string | null; name: string }[];
  addedBy: MemoryAuthor | null;
  /** When Otterflo saved it, for its saves of the last 90 days; else null. */
  savedAt: string | null;
  replaces: string | null;
  /** Personal only, and only to its person: the scope the audience rule kept it from. */
  shareTo?: { scope: Exclude<MemoryScope, "personal">; team?: Named | null; project?: Named | null } | null;
  /** Personal only, and only to its person: learned from something only they may see. */
  hidden?: boolean;
  /** Indexed with `secret`: a line people typed that fails "Never stored". Agents never see it. */
  secret?: boolean;
  url: string;
  canEdit: boolean;
  canUndo: boolean;
}

/** One memory file. */
export interface MemoryPart {
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  path: string;
  /** Null for the workspace's own file, stored by Otterflo. */
  nodeId: string | null;
  version: number;
  canEdit: boolean;
  facts: Memory[];
  past: Memory[];
  pastCount: number;
  limits: { facts: number; past: number; bytes: number };
  problem: "over_limit" | "unreadable" | null;
}

export type SuggestionStatus = "pending" | "deciding" | "added" | "dismissed" | "expired";

/** Under Ask first, a memory that waits for someone's Add or Not now. */
export interface MemorySuggestion {
  id: string;
  kind: "memory_suggestion";
  scope: Exclude<MemoryScope, "personal">;
  team: Named | null;
  project: Named | null;
  text: string;
  factKind: MemoryKind;
  since: string;
  replaces: string | null;
  /** The words of the fact it replaces, for "Replaces: …". The contract leaves it to the screen; the API may send it. */
  replacesText?: string | null;
  source: MemorySource | null;
  asker: { person: { userId: string; name: string }; agent: { id: string; name: string } | null; runId: string | null };
  from: "extraction" | "remember" | "share" | "person";
  status: SuggestionStatus;
  decidedBy: { userId: string; name: string } | null;
  memoryId: string | null;
  /** The asker's one sentence why, when they gave one. */
  reason?: string | null;
  /** Whether the caller may Add or say Not now; the list also holds the caller's own asks. */
  canAnswer?: boolean;
  createdAt: string;
  expiresAt: string;
  handledAt: string | null;
}

/** What was saved lately, for the Guide's history. */
export interface RecentMemory {
  memory: Memory;
  savedAt: string;
  where: { chatId: string | null; taskId: string | null; runId: string | null };
  action: "saved" | "replaced" | "suggested";
  /** For `replaced`: the words of the fact it moved to Past ("was December 15"). */
  replacedText?: string | null;
}

export interface ForgottenMemory {
  id: string;
  text: string;
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  forgottenAt: string;
  forgottenBy: { userId: string; name: string } | null;
  restoreUntil: string;
}

export type MemoryMode = "auto" | "ask";

export interface MemorySettings {
  enabled: boolean;
  learn: boolean;
  workspaceMode: MemoryMode;
  teams: { teamId: string; name: string; mode: MemoryMode }[];
  me: { learnAboutMe: boolean };
  /** Whether the workspace has a model to learn with ("No model"). */
  model: boolean;
}

export interface MemorySettingsPatch {
  enabled?: boolean;
  learn?: boolean;
  workspaceMode?: MemoryMode;
  teams?: { teamId: string; mode: MemoryMode }[];
  me?: { learnAboutMe: boolean };
}

/** The workspace's own file, stored by Otterflo, as text. */
export interface WorkspaceMemoryFile {
  content: string;
  version: number;
  updatedAt: string | null;
  updatedBy: { userId: string | null; name: string } | null;
}

/** Where a new memory or a share goes. */
export interface MemoryTarget {
  scope: MemoryScope;
  teamId?: string;
  projectId?: string;
}

export interface AddMemoryInput extends MemoryTarget {
  text: string;
  kind?: MemoryKind;
  since?: string;
  replaces?: string;
}

export interface EditMemoryInput {
  text?: string;
  kind?: MemoryKind;
  since?: string;
  /** Moves the old fact to Past and puts the new words in its place. */
  changed?: boolean;
}

export type NoteAction = "saved" | "replaced" | "suggested" | "kept_personal";

/**
 * A chat line or a task activity line ("The chat line"): an automatic save or suggestion, shown
 * where it was learned. The contract names the route and the table (`memory_notes`) but not the
 * row's fields; these are the table's columns as the line needs them.
 */
export interface MemoryNote {
  id: string;
  at: string;
  action: NoteAction;
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  /** The memory saved (null for a suggestion). */
  memory: Memory | null;
  /** The suggestion made under Ask first. */
  suggestion: Pick<MemorySuggestion, "id" | "text" | "status"> | null;
  /** The fact's words, as saved or suggested. */
  text: string;
  /** For `replaced`: the old fact's words ("was December 15"). */
  replacedText: string | null;
  runId: string | null;
  /** Undone already: the line reads "Forgotten · Restore". */
  undone: boolean;
}
