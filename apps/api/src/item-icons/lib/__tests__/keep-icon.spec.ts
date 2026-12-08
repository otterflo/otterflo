import { describe, expect, it } from 'vitest';
import { holdsIconLine, keepIcon } from '../keep-icon.js';

const task = (icon: string | null, rest = 'status: todo') => `---\nid: MKT-1\ntitle: A\n${icon === null ? '' : `icon: ${icon}\n`}${rest}\n---\n\nBody.\n`;

describe('keepIcon: agents never set icons', () => {
  it('puts back a changed icon line, keeping the rest of what the agent wrote', () => {
    const next = task('🔥', 'status: done');
    expect(keepIcon(task('🎄'), next)).toEqual({ text: task('🎄', 'status: done'), kept: true });
  });

  it('drops an icon line the agent added, and one in a new file', () => {
    expect(keepIcon(task(null), task('🔥'))).toEqual({ text: task(null), kept: true });
    expect(keepIcon(null, task('icon:star:red'))).toEqual({ text: task(null), kept: true });
  });

  it('puts back an icon line the agent removed, before the closing line', () => {
    expect(keepIcon(task('🎄'), task(null, 'status: done'))).toEqual({ text: '---\nid: MKT-1\ntitle: A\nstatus: done\nicon: 🎄\n---\n\nBody.\n', kept: true });
  });

  it('leaves the file alone when the icon is the same, however it is quoted', () => {
    const next = task('"🎄"', 'status: done');
    expect(keepIcon(task('🎄'), next)).toEqual({ text: next, kept: false });
    expect(keepIcon(null, task(null))).toEqual({ text: task(null), kept: false });
    expect(keepIcon(task('🎄'), 'No front matter.')).toEqual({ text: 'No front matter.', kept: false });
  });

  it('keeps Windows line endings', () => {
    const before = '---\r\nname: Spring\r\nicon: 🌱\r\n---\r\n';
    expect(keepIcon(before, '---\r\nname: Spring\r\nicon: 🔥\r\n---\r\n')).toEqual({ text: before, kept: true });
  });

  it('covers task files and project.md only', () => {
    expect(holdsIconLine('/Marketing/tasks/MKT-1 A.md')).toBe(true);
    expect(holdsIconLine('/Marketing/projects/Spring/project.md')).toBe(true);
    expect(holdsIconLine('/Marketing/notes.md')).toBe(false);
  });
});
