import { describe, expect, it } from 'vitest';
import { memoryFileRefusal } from '../memory-file-guard.js';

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
