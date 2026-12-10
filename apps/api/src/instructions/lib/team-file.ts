// A team's instructions are its team folder's own AGENTS.md (contracts/agents-anywhere.md,
// "Instructions"): people edit it in Files as any document; agents change it only through
// update_instructions, so the file tools refuse it for them. A team folder's own CLAUDE.md and
// CLAUDE.local.md are refused too: Claude Code reads them as instructions in every run in the
// team. A run's save-back keeps them the same way (crates/otterflo-save-rules). Names compare as
// storage compares them (`nameKey`): storage takes `AGENTſ.md` for `AGENTS.md`. Framework-free.
import { nameKey } from '../../common/lib/name-key.js';

export const TEAM_FILE = 'AGENTS.md';

/** `/Marketing/AGENTS.md`. */
export const teamFilePath = (teamFolder: string) => `/${teamFolder}/${TEAM_FILE}`;

/** The team folder whose top AGENTS.md `path` is (any spelling storage takes for it), or null. */
export function teamFileFolder(path: string): string | null {
  const names = path.split('/').filter(Boolean);
  return names.length === 2 && nameKey(names[1]!) === nameKey(TEAM_FILE) ? names[0]! : null;
}

/** The files Claude Code reads as instructions beside a team's AGENTS.md. */
export const TEAM_CLAUDE_FILES = ['CLAUDE.md', 'CLAUDE.local.md'] as const;

/** The team folder whose top CLAUDE.md or CLAUDE.local.md `path` is (any spelling storage takes for it), and which, or null. */
export function teamClaudeFile(path: string): { folder: string; file: (typeof TEAM_CLAUDE_FILES)[number] } | null {
  const names = path.split('/').filter(Boolean);
  if (names.length !== 2) return null;
  const file = TEAM_CLAUDE_FILES.find((name) => nameKey(name) === nameKey(names[1]!));
  return file ? { folder: names[0]!, file } : null;
}

/** What write_file, convert_document and restore_version say for a team's instructions file or its CLAUDE.md; null for any other path. */
export function teamFileRefusal(path: string): string | null {
  const folder = teamFileFolder(path);
  if (folder !== null) return `${teamFilePath(folder)} is the ${folder} team's instructions. Change it with update_instructions.`;
  const claude = teamClaudeFile(path);
  if (claude !== null) return `/${claude.folder}/${claude.file} is instructions Claude Code follows in the ${claude.folder} team. Change the team's instructions with update_instructions.`;
  return null;
}
