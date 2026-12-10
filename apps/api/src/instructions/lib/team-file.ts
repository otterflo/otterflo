// A team's instructions are its team folder's own AGENTS.md (contracts/agents-anywhere.md,
// "Instructions"): people edit it in Files as any document; agents change it only through
// update_instructions, so the file tools refuse it for them. A team folder's own CLAUDE.md is
// refused too: Claude Code reads it as instructions in every run in the team. A run's save-back
// keeps both the same way (crates/otterflo-save-rules). Framework-free.

export const TEAM_FILE = 'AGENTS.md';

/** `/Marketing/AGENTS.md`. */
export const teamFilePath = (teamFolder: string) => `/${teamFolder}/${TEAM_FILE}`;

/** The team folder whose top AGENTS.md `path` is (any letter case), or null. */
export function teamFileFolder(path: string): string | null {
  const names = path.split('/').filter(Boolean);
  return names.length === 2 && names[1]!.toLowerCase() === TEAM_FILE.toLowerCase() ? names[0]! : null;
}

/** The CLAUDE.md Claude Code reads beside a team's instructions. */
export const TEAM_CLAUDE_FILE = 'CLAUDE.md';

/** The team folder whose top CLAUDE.md `path` is (any letter case), or null. */
export function teamClaudeFileFolder(path: string): string | null {
  const names = path.split('/').filter(Boolean);
  return names.length === 2 && names[1]!.toLowerCase() === TEAM_CLAUDE_FILE.toLowerCase() ? names[0]! : null;
}

/** What write_file, convert_document and restore_version say for a team's instructions file or its CLAUDE.md; null for any other path. */
export function teamFileRefusal(path: string): string | null {
  const folder = teamFileFolder(path);
  if (folder !== null) return `${teamFilePath(folder)} is the ${folder} team's instructions. Change it with update_instructions.`;
  const claude = teamClaudeFileFolder(path);
  if (claude !== null) return `/${claude}/${TEAM_CLAUDE_FILE} is instructions Claude Code follows in the ${claude} team. Change the team's instructions with update_instructions.`;
  return null;
}
