import { describe, expect, it } from 'vitest';
import { teamFileFolder, teamFilePath, teamFileRefusal } from '../team-file.js';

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
});
