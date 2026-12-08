import { describe, expect, it } from 'vitest';
import {
  isProjectFilePath,
  isReservedProjectName,
  isTaskPath,
  projectKeyOfTask,
  reservedProjectNameMessage,
  topLevelProjects,
} from '../task-paths.js';

describe('the projects folder (contracts/tasks-api.md, "The projects folder")', () => {
  it('keeps tasks and projects, in any case, out of project names', () => {
    for (const name of ['tasks', 'Tasks', 'projects', 'PROJECTS', ' Projects ']) expect(isReservedProjectName(name)).toBe(true);
    for (const name of ['Spring launch', 'project', 'my projects', 'tasks list']) expect(isReservedProjectName(name)).toBe(false);
    expect(reservedProjectNameMessage(' Projects ')).toBe(`"Projects" isn't a project name: Tasks and Projects are the team's own folders. Pick another name.`);
  });

  it('reads Tasks and Projects in either case: folders from before 2026-12-08 are lower case until renamed', () => {
    expect(isTaskPath('/Marketing/Tasks/MKT-1 Plan.md')).toBe(true);
    expect(isTaskPath('/Marketing/tasks/MKT-1 Plan.md')).toBe(true);
    expect(isTaskPath('/Marketing/Projects/Spring launch/Tasks/MKT-2 Draft.md')).toBe(true);
    expect(isProjectFilePath('/Marketing/Projects/Spring launch/project.md')).toBe(true);
  });

  it('reads a project.md anywhere in a team folder, in projects/ or not', () => {
    expect(isProjectFilePath('/Marketing/projects/Spring launch/project.md')).toBe(true);
    expect(isProjectFilePath('/Marketing/Spring launch/project.md')).toBe(true);
    expect(isProjectFilePath('/Marketing/clients/Acme/Spring launch/PROJECT.md')).toBe(true);
    // A team folder's own project.md, and one in a tasks/ folder (a task file), are not projects.
    expect(isProjectFilePath('/Marketing/project.md')).toBe(false);
    expect(isProjectFilePath('/Marketing/projects/tasks/project.md')).toBe(false);
  });

  it('joins a task in projects/<Project>/tasks/ to its project, and never to the projects folder', () => {
    const task = '/Marketing/projects/Spring launch/tasks/MKT-12 Draft.md';
    expect(isTaskPath(task)).toBe(true);
    expect(projectKeyOfTask(task)).toBe('/marketing/projects/spring launch');
    // The team's own tasks join the team folder; the projects folder holds no tasks of its own.
    expect(projectKeyOfTask('/Marketing/tasks/MKT-3 Plan.md')).toBe('/marketing');
    expect(projectKeyOfTask(task)).not.toBe('/marketing/projects');
  });
});

describe('topLevelProjects', () => {
  const file = (path: string, parentId: string | null = `folder:${path.split('/').slice(0, -1).join('/')}`) => ({ kind: 'file', path, parentId });

  it('finds the project folders right in the team folder, by path', () => {
    const found = topLevelProjects('/Marketing', [
      { kind: 'folder', path: '/Marketing/Spring launch', parentId: 'root' },
      file('/Marketing/Spring launch/project.md'),
      file('/Marketing/brief/Project.MD'),
      // Already in projects/, deeper than two levels: never listed with depth 2, and never one.
      file('/Marketing/projects/Summer/project.md'),
      // A task file named project.md, a look-alike, the team folder's own project.md, and another team's.
      file('/Marketing/tasks/project.md'),
      file('/Marketing/notes/my-project.md'),
      file('/Marketing/project.md'),
      file('/Sales/Q3/project.md'),
    ]);
    expect(found).toEqual([
      { folderId: 'folder:/Marketing/Spring launch', path: '/Marketing/Spring launch', name: 'Spring launch' },
      { folderId: 'folder:/Marketing/brief', path: '/Marketing/brief', name: 'brief' },
    ]);
  });

  it("names the team folder regardless of case, and finds a project folder called projects too (it is the projects folder)", () => {
    expect(topLevelProjects('/marketing', [file('/Marketing/Projects/project.md')])).toEqual([
      { folderId: 'folder:/Marketing/Projects', path: '/Marketing/Projects', name: 'Projects' },
    ]);
  });

  it('needs a team folder and a parent', () => {
    expect(topLevelProjects('/Marketing/Spring launch', [file('/Marketing/Spring launch/project.md')])).toEqual([]);
    expect(topLevelProjects('/Marketing', [file('/Marketing/Spring launch/project.md', null)])).toEqual([]);
  });
});
