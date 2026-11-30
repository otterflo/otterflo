import { describe, expect, it } from 'vitest';
import { checkTaskText } from '../task-check.js';
import { NOT_TEXT } from '../task-file.js';

describe('checkTaskText', () => {
  it('reads text as the index would read a task file at the path', () => {
    expect(checkTaskText('/Marketing/tasks/MKT-12 Draft.md', '---\nid: MKT-12\ntitle: Fix: login\nstatus: doing\nassignee: agent:claude-code\n---\n')).toEqual({
      task: true,
      error: null,
      recovered: true,
      fields: { id: 'MKT-12', title: 'Fix: login', status: 'in_progress', priority: 'none', assignee: 'agent:claude-code', reviewer: null, labels: [], due: null, design: null },
    });
    const broken = checkTaskText('/Marketing/Spring launch/tasks/Notes.md', '---\ntitle: Notes\nstatus: whenever\n---\n');
    expect(broken).toMatchObject({ task: true, recovered: false, fields: { id: null, title: 'Notes', status: null } });
    expect(broken.error).toMatch(/This task has no id\..*The status "whenever" isn't one Otterflo knows/);
  });

  it('says a path outside a tasks/ folder is not a task file, and reads nothing else', () => {
    for (const path of ['/Marketing/notes.md', '/Marketing/tasks/data.csv', '/Marketing/Spring launch/project.md', '/tasks/x.md']) {
      expect(checkTaskText(path, '---\nstatus: doing!\n---\n'), path).toEqual({ task: false, error: null, recovered: null, fields: null });
    }
  });

  it('flags text the index would not read: binary, or over 512 KB', () => {
    expect(checkTaskText('/General/tasks/GEN-1 A.md', 'a\u0000b').error).toBe(NOT_TEXT);
    expect(checkTaskText('/General/tasks/GEN-1 A.md', `---\nid: GEN-1\n---\n${'x'.repeat(513 * 1024)}`).error).toMatch(/larger than 512 KB/);
  });
});
