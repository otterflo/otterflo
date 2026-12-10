// Memory's part of the generated files (contracts/memory.md, "Run start", "In AGENTS.md"): the
// "What Otterflo remembers" section, one named producer that AGENTS.md (and the built-in agent's
// guide) appends after the instructions, and the generated, read-only MEMORY.md at the top (the
// workspace's own file). The memory module fills them through MemoryLayers. Framework-free.
import { type LoadGroup, memoryLine, type Picked, renderMemorySection } from '../../memory/lib/load.js';

export const MEMORY_PATH = 'MEMORY.md';

/** The section's own budget in AGENTS.md: the facts' 6,000 characters, with room for the intro and headings. */
export const MEMORY_SECTION_CHARS = 8_000;

/** A device's AGENTS.md says where the memory files are: their facts aren't all inline there. */
export const MEMORY_FILES_LINE =
  "Memory files: /MEMORY.md (the workspace's), /<teamspace>/MEMORY.md, a project's MEMORY.md beside its project.md, and /Private/MEMORY.md (only yours). Read the ones for where you work.";

/** The CLAUDE.md line: facts are in AGENTS.md, and only remember saves new ones. */
export const MEMORY_CLAUDE_LINE = '- Facts Otterflo remembers are in AGENTS.md; save new ones with remember, never by editing a MEMORY.md.';

/** What a run, or a person's device, loads of memory. */
export interface LoadedMemories {
  /** The files' headings, in the order the section shows them. */
  groups: LoadGroup[];
  /** The facts picked within the budget, best first, and how many didn't fit. */
  picked: Picked;
  /** A line after the facts: where the memory files are (a device's AGENTS.md); null for a run. */
  where: string | null;
  /** The workspace's MEMORY.md as it is, for the generated read-only file; null when it has nothing. */
  file: string | null;
}

/** Whose run, for the memory module (MemoryLayers). */
export interface RunMemoryScope {
  workspaceId: string;
  userId: string;
  run: {
    id: string;
    kind: 'chat' | 'task' | 'fix';
    chatId: string | null;
    taskId: string | null;
    messageId: string | null;
    /** The run's words: a chat run's message; a task run's instruction (its task's title and description). */
    instruction: string;
  };
  /** The teamspaces whose memories it loads, as its instructions' (General first): a task run's, its task's. */
  teams: ReadonlyArray<{ id: string; name: string }>;
  /** A chat that had other readers when the run started: nothing personal. */
  shared: boolean;
  /** A task run's folder. */
  taskFolder: { path: string; rootId: string } | null;
  /**
   * A chat run's focus, when it is a project, by its id in the project index (contracts/agent-runs.md,
   * "A chat's focus"): its memories load as an attached project's do. Absent or null: none.
   */
  chatProject?: { id: string } | null;
}

/** A person's own device files, for the memory module. */
export interface PersonMemoryScope {
  workspaceId: string;
  userId: string;
  /** The teamspaces the person is in (General first). */
  teams: ReadonlyArray<{ id: string; name: string }>;
}

/** What the memory module provides (`MemoryLayers.use`). */
export interface MemorySource {
  forRun(scope: RunMemoryScope): Promise<LoadedMemories | null>;
  forPerson(scope: PersonMemoryScope): Promise<LoadedMemories | null>;
}

/** The section rendered, its `where` line after the facts. */
function render(loaded: LoadedMemories, picked: Picked): string | null {
  const section = renderMemorySection(loaded.groups, picked);
  if (!section) return null;
  return loaded.where ? `${section.trimEnd()}\n\n${loaded.where}\n` : section;
}

/**
 * "What Otterflo remembers", within `max` characters: when it doesn't fit, the lowest-scored facts
 * go first, each counted in "N more in these places". Null when nothing is loaded or nothing fits.
 */
export function memorySection(loaded: LoadedMemories | null | undefined, max: number = MEMORY_SECTION_CHARS): string | null {
  if (!loaded || !loaded.picked.facts.length) return null;
  let picked = loaded.picked;
  let text = render(loaded, picked);
  while (text && text.length > max && picked.facts.length) {
    // Best first: the last is the lowest score.
    const facts = picked.facts.slice(0, -1);
    const dropped = picked.facts.at(-1)!;
    picked = { facts, left: picked.left + 1, chars: picked.chars - memoryLine(dropped).length - 1 };
    text = facts.length ? render(loaded, picked) : null;
  }
  return text && text.length <= max ? text : null;
}

/** The generated MEMORY.md: the workspace's file, read only, under the generated files' marker. Null without one. */
export function memoryFile(loaded: LoadedMemories | null | undefined, marker: string): { path: string; content: string } | null {
  const text = loaded?.file?.replace(/^﻿/, '');
  if (!text?.trim()) return null;
  return { path: MEMORY_PATH, content: `${marker}\n${text.endsWith('\n') ? text : `${text}\n`}` };
}
