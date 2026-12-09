import { describe, expect, it } from 'vitest';
import { caseRenames } from '../folder-case.js';

const root = 'root';
const folder = (id: string, parentId: string, path: string) => ({ id, kind: 'folder', name: path.split('/').at(-1)!, path, parentId });
const file = (id: string, parentId: string, path: string) => ({ id, kind: 'file', name: path.split('/').at(-1)!, path, parentId });

describe('caseRenames', () => {
  it("capitalizes the team's own folders and each project's tasks folder, deepest first", () => {
    const nodes = [
      folder('t', root, '/Marketing/tasks'),
      folder('p', root, '/Marketing/projects'),
      folder('spring', 'p', '/Marketing/projects/Spring launch'),
      file('spring-md', 'spring', '/Marketing/projects/Spring launch/project.md'),
      folder('spring-tasks', 'spring', '/Marketing/projects/Spring launch/tasks'),
      // A project from before the projects folder, right in the team folder.
      folder('old', root, '/Marketing/Old launch'),
      file('old-md', 'old', '/Marketing/Old launch/PROJECT.md'),
      folder('old-tasks', 'old', '/Marketing/Old launch/TASKS'),
    ];
    expect(caseRenames(root, nodes)).toEqual([
      { nodeId: 'spring-tasks', path: '/Marketing/projects/Spring launch/tasks', name: 'Tasks' },
      { nodeId: 'old-tasks', path: '/Marketing/Old launch/TASKS', name: 'Tasks' },
      { nodeId: 'p', path: '/Marketing/projects', name: 'Projects' },
      { nodeId: 't', path: '/Marketing/tasks', name: 'Tasks' },
    ]);
  });

  it('leaves capitalized folders, other tasks folders and files alone', () => {
    const nodes = [
      folder('t', root, '/Marketing/Tasks'),
      folder('p', root, '/Marketing/Projects'),
      folder('notes', root, '/Marketing/Notes'),
      folder('deep', 'notes', '/Marketing/Notes/tasks'),
      folder('pp', 'notes', '/Marketing/Notes/projects'),
      file('f', root, '/Marketing/tasks'),
    ];
    expect(caseRenames(root, nodes)).toEqual([]);
  });

  it("doesn't count a project.md that is itself a task file", () => {
    const nodes = [
      folder('t', root, '/Marketing/Tasks'),
      file('task', 't', '/Marketing/Tasks/project.md'),
      folder('inner', 't', '/Marketing/Tasks/tasks'),
    ];
    expect(caseRenames(root, nodes)).toEqual([]);
  });
});
