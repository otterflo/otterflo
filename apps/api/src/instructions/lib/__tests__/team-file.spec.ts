import { describe, expect, it } from 'vitest';
import { teamClaudeFile, teamFileFolder, teamFilePath, teamFileRefusal } from '../team-file.js';

describe("a team's instructions file", () => {
  it("is a team folder's own AGENTS.md, in any letter case, and nothing deeper", () => {
    expect(teamFileFolder('/Marketing/AGENTS.md')).toBe('Marketing');
    expect(teamFileFolder('/Marketing/agents.md')).toBe('Marketing');
    expect(teamFileFolder('/Marketing/Spring/AGENTS.md')).toBeNull();
    expect(teamFileFolder('/AGENTS.md')).toBeNull();
    expect(teamFileFolder('/Marketing/README.md')).toBeNull();
    expect(teamFilePath('Marketing')).toBe('/Marketing/AGENTS.md');
  });

  it('says why the file tools leave it to update_instructions', () => {
    expect(teamFileRefusal('/Marketing/agents.md')).toBe("/Marketing/AGENTS.md is the Marketing team's instructions. Change it with update_instructions.");
    expect(teamFileRefusal('/Marketing/plan.md')).toBeNull();
  });

  // Claude Code reads a team folder's own CLAUDE.md as instructions in every run in the team.
  it("refuses a team folder's own CLAUDE.md and CLAUDE.local.md too, in any letter case, and nothing deeper", () => {
    expect(teamClaudeFile('/Marketing/CLAUDE.md')).toEqual({ folder: 'Marketing', file: 'CLAUDE.md' });
    expect(teamClaudeFile('/Marketing/claude.LOCAL.md')).toEqual({ folder: 'Marketing', file: 'CLAUDE.local.md' });
    expect(teamClaudeFile('/Marketing/Spring/CLAUDE.md')).toBeNull();
    expect(teamClaudeFile('/CLAUDE.md')).toBeNull();
    expect(teamFileRefusal('/Marketing/CLAUDE.local.md')).toBe(
      "/Marketing/CLAUDE.local.md is instructions Claude Code follows in the Marketing team. Change the team's instructions with update_instructions.",
    );
    expect(teamFileFolder('/Marketing/CLAUDE.md')).toBeNull();
    expect(teamFileRefusal('/Marketing/claude.md')).toBe(
      "/Marketing/CLAUDE.md is instructions Claude Code follows in the Marketing team. Change the team's instructions with update_instructions.",
    );
    expect(teamFileRefusal('/Marketing/Spring/CLAUDE.md')).toBeNull();
  });
});
