import { describe, expect, it } from 'vitest';
import { memoryFileRefusal, projectFileRefusal } from '../memory-file-guard.js';

const projects = async (folder: string) => folder.toLowerCase() === '/fernway/projects/spring launch';

describe('memoryFileRefusal', () => {
  it('refuses a team folder’s top MEMORY.md, a person root’s and a project’s, in any case', async () => {
    expect(await memoryFileRefusal('/Fernway/MEMORY.md', projects)).toBe('/Fernway/MEMORY.md is what Otterflo remembers for Fernway. Suggest a change with remember.');
    expect(await memoryFileRefusal('Fernway/memory.md', projects)).toBe('/Fernway/memory.md is what Otterflo remembers for Fernway. Suggest a change with remember.');
    expect(await memoryFileRefusal('/Private/MEMORY.md', projects)).toBe('/Private/MEMORY.md is what Otterflo remembers for you. Suggest a change with remember.');
    expect(await memoryFileRefusal('/Fernway/Projects/Spring launch/MEMORY.md', projects)).toContain('remembers for Spring launch');
  });

  it('leaves every other file alone, and asks about a project only for a deeper MEMORY.md', async () => {
    let asked = 0;
    const counting = async (folder: string) => {
      asked++;
      return projects(folder);
    };
    expect(await memoryFileRefusal('/Fernway/Notes/MEMORY.md', counting)).toBeNull();
    expect(await memoryFileRefusal('/Fernway/plan.md', counting)).toBeNull();
    expect(await memoryFileRefusal('/MEMORY.md', counting)).toBeNull();
    expect(await memoryFileRefusal('/Private/Notes/MEMORY.md', counting)).toBeNull();
    expect(await memoryFileRefusal('/Chat files 0193f2aa-0000-4000-8000-000000000001/MEMORY.md', counting)).toBeNull();
    expect(asked).toBe(1);
  });
});

// Security review 2026-12-08: an agent could write a MEMORY.md in a plain folder (allowed), then a
// project.md beside it, turning its own text into a project's memory.
describe('projectFileRefusal', () => {
  const files = new Set(['/fernway/notes/memory.md', '/fernway/projects/spring launch/project.md', '/fernway/projects/spring launch/memory.md']);
  const exists = async (path: string) => files.has(path.toLowerCase());

  it('refuses a new project.md beside a MEMORY.md, in any case', async () => {
    expect(await projectFileRefusal('/Fernway/Notes/project.md', exists)).toBe(
      '/Fernway/Notes holds a MEMORY.md, so a project.md there would make it what Otterflo remembers for a project. Make the project in Otterflo, or move that MEMORY.md out first.',
    );
    expect(await projectFileRefusal('Fernway/Notes/PROJECT.md', exists)).toContain('holds a MEMORY.md');
  });

  it("leaves an existing project's project.md, folders without a MEMORY.md, Private and chats' files alone", async () => {
    expect(await projectFileRefusal('/Fernway/Projects/Spring launch/project.md', exists)).toBeNull();
    expect(await projectFileRefusal('/Fernway/Drafts/project.md', exists)).toBeNull();
    expect(await projectFileRefusal('/Fernway/Notes/plan.md', exists)).toBeNull();
    expect(await projectFileRefusal('/Private/Notes/project.md', async () => true)).toBeNull();
    expect(await projectFileRefusal('/Chat files 0193f2aa-0000-4000-8000-000000000001/x/project.md', async () => true)).toBeNull();
  });
});
