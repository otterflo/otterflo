import { describe, expect, it } from 'vitest';
import { describePlace, holdToPlace, type ProjectPlace, type TeamPlace, whereTheWorkWas } from '../where-work-was.js';

const general: TeamPlace = { teamId: 't-gen', rootId: 'r-gen', name: 'General', general: true };
const fernway: TeamPlace = { teamId: 't-fern', rootId: 'r-fern', name: 'Fernway', general: false };
const coppervale: TeamPlace = { teamId: 't-copv', rootId: 'r-copv', name: 'Coppervale', general: false };
const teams = [general, fernway, coppervale];
const spring: ProjectPlace = { projectId: 'p-spring', rootId: 'r-fern', folder: '/Fernway/Projects/Spring launch', name: 'Spring launch' };
const summer: ProjectPlace = { projectId: 'p-summer', rootId: 'r-fern', folder: '/Fernway/Projects/Summer', name: 'Summer' };
const projects = [spring, summer];

describe('whereTheWorkWas', () => {
  it('is one teamspace when everything touched sits in it, and the project when every path is in one', () => {
    expect(whereTheWorkWas([{ rootId: 'r-fern', path: '/Fernway/docs/Launch plan.md' }], teams, projects)).toEqual({ kind: 'one', team: fernway, project: null });
    expect(
      whereTheWorkWas(
        [
          { rootId: 'r-fern', path: '/Fernway/Projects/Spring launch/tasks/FERN-2 Write.md' },
          { rootId: 'r-fern', path: '/fernway/projects/spring launch/plan.md' },
        ],
        teams,
        projects,
      ),
    ).toEqual({ kind: 'one', team: fernway, project: spring });
    // A step without a path, or two projects: the teamspace only.
    expect(whereTheWorkWas([{ rootId: 'r-fern', path: '/Fernway/Projects/Spring launch/a.md' }, { rootId: 'r-fern' }], teams, projects)).toEqual({ kind: 'one', team: fernway, project: null });
    expect(whereTheWorkWas([{ rootId: 'r-fern', path: '/Fernway/Projects/Spring launch/a.md' }, { rootId: 'r-fern', path: '/Fernway/Projects/Summer/b.md' }], teams, projects).kind).toBe('one');
  });

  it('is mixed across teamspaces or for a step that counts as every folder, and none outside team folders', () => {
    expect(whereTheWorkWas([{ rootId: 'r-fern' }, { rootId: 'r-copv' }], teams, projects)).toEqual({ kind: 'mixed', teams: [fernway, coppervale] });
    expect(whereTheWorkWas([{ rootId: 'r-fern' }], teams, projects, { unplaced: true })).toEqual({ kind: 'mixed', teams: [fernway] });
    // A person's Private, a chat's own files: no teamspace of their own.
    expect(whereTheWorkWas([{ rootId: 'r-private' }], teams, projects)).toEqual({ kind: 'none' });
    expect(whereTheWorkWas([], teams, projects)).toEqual({ kind: 'none' });
    expect(whereTheWorkWas([{ rootId: 'r-private' }, { rootId: 'r-fern' }], teams, projects)).toEqual({ kind: 'one', team: fernway, project: null });
  });
});

describe('holdToPlace', () => {
  const one = whereTheWorkWas([{ rootId: 'r-fern', path: '/Fernway/Projects/Spring launch/a.md' }], teams, projects);
  const teamOnly = whereTheWorkWas([{ rootId: 'r-fern', path: '/Fernway/docs/a.md' }], teams, projects);

  it("holds a teamspace or project candidate to the place's, whatever the model named", () => {
    expect(holdToPlace({ scope: 'team', team: 'Coppervale' }, one)).toEqual({ scope: 'team', teamId: 't-fern', projectId: null, shareTo: null });
    expect(holdToPlace({ scope: 'project' }, one)).toEqual({ scope: 'project', teamId: 't-fern', projectId: 'p-spring', shareTo: null });
    expect(holdToPlace({ scope: 'project' }, teamOnly)).toEqual({ scope: 'team', teamId: 't-fern', projectId: null, shareTo: null });
    expect(holdToPlace({ scope: 'personal' }, one)).toEqual({ scope: 'personal', teamId: null, projectId: null, shareTo: null });
  });

  it('gives the workspace only from General', () => {
    expect(holdToPlace({ scope: 'workspace' }, one)).toEqual({ scope: 'team', teamId: 't-fern', projectId: null, shareTo: null });
    const inGeneral = whereTheWorkWas([{ rootId: 'r-gen' }], teams, projects);
    expect(holdToPlace({ scope: 'workspace' }, inGeneral)).toEqual({ scope: 'workspace', teamId: null, projectId: null, shareTo: null });
  });

  it('keeps mixed or placeless work personal, with Share when the model named a touched teamspace', () => {
    const mixed = whereTheWorkWas([{ rootId: 'r-fern' }, { rootId: 'r-copv' }], teams, projects);
    expect(holdToPlace({ scope: 'team', team: 'fernway' }, mixed)).toEqual({ scope: 'personal', teamId: null, projectId: null, shareTo: 'team:t-fern' });
    expect(holdToPlace({ scope: 'team', team: 'General' }, mixed).shareTo).toBeNull();
    expect(holdToPlace({ scope: 'workspace' }, { kind: 'none' })).toEqual({ scope: 'personal', teamId: null, projectId: null, shareTo: null });
  });

  it('describes the place for the prompt', () => {
    expect(describePlace(one)).toBe('Fernway · Spring launch');
    expect(describePlace({ kind: 'none' })).toBe('nowhere in a team folder');
    expect(describePlace({ kind: 'mixed', teams: [fernway, coppervale] })).toBe('mixed: Fernway, Coppervale');
  });
});
