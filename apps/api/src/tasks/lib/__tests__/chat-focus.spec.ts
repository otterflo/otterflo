import { describe, expect, it } from 'vitest';
import { focusNote } from '../chat-focus.js';

describe("a chat run's focus note (contracts/agent-runs.md, \"A chat's focus\")", () => {
  it('names a team and its folder', () => {
    expect(focusNote({ kind: 'team', name: 'Marketing', path: '/Marketing' })).toBe(
      'This chat is focused on the Marketing teamspace: its folder is /Marketing. Work from that folder, and keep what you make there unless your person asks otherwise.',
    );
  });

  it('names a project, its team, its folder and its project.md, as a task run in it is told where it works', () => {
    expect(focusNote({ kind: 'project', name: 'Spring launch', path: '/Marketing/Projects/Spring launch', teamName: 'Marketing' })).toBe(
      'This chat is focused on the project Spring launch, in the Marketing teamspace: its folder is /Marketing/Projects/Spring launch, and its project.md there says what the project is. ' +
        'Read it first, work from that folder, and keep what you make for the project there unless your person asks otherwise.',
    );
    expect(focusNote({ kind: 'project', name: 'Loose', path: '/Archive/Loose' })).toContain('This chat is focused on the project Loose: its folder is /Archive/Loose,');
  });
});
