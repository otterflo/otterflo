import { describe, expect, it } from 'vitest';
import { type ReachedTeam, runInstructionTeams } from '../instructions.js';

// Alex is in General and Marketing, not Finance; a shared chat's readers can't open Development.
const teams: ReachedTeam[] = [
  { id: 'gen', name: 'General', rootId: 'r-gen', member: true },
  { id: 'dev', name: 'Development', rootId: 'r-dev', member: true },
  { id: 'fin', name: 'Finance', rootId: 'r-fin', member: false },
  { id: 'mkt', name: 'Marketing', rootId: 'r-mkt', member: true },
];
const everything = () => true;
const sharedChat = (rootId: string) => rootId !== 'r-dev';
const names = (picked: Array<{ name: string }>) => picked.map((team) => team.name);

describe('runInstructionTeams', () => {
  it("gives a chat run each of its person's teams it reaches, General first, and never a team they aren't in", () => {
    expect(names(runInstructionTeams('chat', teams, everything, null))).toEqual(['General', 'Development', 'Marketing']);
    expect(runInstructionTeams('chat', teams, everything, null)[0]).toEqual({ id: 'gen', name: 'General' });
  });

  it('gives a shared chat only the teams every reader can open', () => {
    expect(names(runInstructionTeams('chat', teams, sharedChat, null))).toEqual(['General', 'Marketing']);
  });

  it("gives a fix run what a chat run gets: it reads as a chat only its person reads", () => {
    expect(runInstructionTeams('fix', teams, everything, null)).toEqual(runInstructionTeams('chat', teams, everything, null));
  });

  it("gives a task run its task's team only, whoever its person is", () => {
    expect(names(runInstructionTeams('task', teams, everything, 'r-mkt'))).toEqual(['Marketing']);
    // A task in a team its person isn't in (an owner's run): still that team's, and only it.
    expect(names(runInstructionTeams('task', teams, everything, 'r-fin'))).toEqual(['Finance']);
    // A root no team owns, or no folder: none.
    expect(runInstructionTeams('task', teams, everything, 'r-private')).toEqual([]);
    expect(runInstructionTeams('task', teams, everything, null)).toEqual([]);
  });

  it("adds a chat's focus's team (a team's, or the one holding its project), as a task run there gets it, when the run reaches it", () => {
    expect(names(runInstructionTeams('chat', teams, everything, null, 'r-fin'))).toEqual(['General', 'Development', 'Finance', 'Marketing']);
    // A shared chat whose readers can't open the project's team folder: not its instructions.
    expect(names(runInstructionTeams('chat', teams, sharedChat, null, 'r-dev'))).toEqual(['General', 'Marketing']);
    // A team they are in already: once.
    expect(names(runInstructionTeams('chat', teams, everything, null, 'r-mkt'))).toEqual(['General', 'Development', 'Marketing']);
  });
});
