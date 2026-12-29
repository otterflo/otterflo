import { describe, expect, it } from 'vitest';
import { type FileProblem, fixInstruction, LAST_GOOD_CHARS } from '../fix-instruction.js';

const problem: FileProblem = {
  kind: 'task',
  path: '/Marketing/tasks/MKT-12 Draft launch emails.md',
  nodeId: '00000000-0000-4000-8000-000000000001',
  rootId: '00000000-0000-4000-8000-000000000002',
  version: 4,
  problem: 'The status "doing!" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.',
  lastGood: null,
};

describe('fixInstruction', () => {
  it("names the file and the problem, gives the format's rules, and says how to go about it", () => {
    const text = fixInstruction(problem);
    expect(text.startsWith("Fix the file /Marketing/tasks/MKT-12 Draft launch emails.md. Otterflo can't read it as it is.")).toBe(true);
    expect(text).toContain('What\'s wrong: The status "doing!" isn\'t one Otterflo knows.');
    expect(text).toContain('- A task file is Markdown in a tasks/ folder.');
    expect(text).toContain('status (backlog, todo, in_progress, in_review, done or canceled)');
    expect(text).toContain('Keep what the person meant. Change nothing that isn\'t broken.');
    expect(text).toContain("If it can't be fixed, change nothing and say why in one sentence.");
    expect(text).toContain('You can change only this file.');
    expect(text).not.toContain('last version that read cleanly');
  });

  it("gives each kind of file its own rules", () => {
    expect(fixInstruction({ ...problem, kind: 'project', path: '/Marketing/Spring launch/project.md' })).toContain('target_date');
    expect(fixInstruction({ ...problem, kind: 'design', path: '/Marketing/Social posts/design.json' })).toContain('design.json is one JSON object');
    expect(fixInstruction({ ...problem, kind: 'artboard', path: '/Marketing/Social posts/artboards/k3f9x2ab.html' })).toContain('exactly one root element');
  });

  it('carries the last good version, fenced so its own backticks never end the fence', () => {
    const text = fixInstruction({ ...problem, lastGood: { version: 3, text: '---\nid: MKT-12\nstatus: todo\n---\n\n```js\nx()\n```' } });
    expect(text).toContain('Its last version that read cleanly was version 3:\n\n````\n---\nid: MKT-12');
    expect(text).toContain('```\n````');
  });

  it('cuts a long last good version', () => {
    const text = fixInstruction({ ...problem, lastGood: { version: 3, text: 'a'.repeat(LAST_GOOD_CHARS + 50) } });
    expect(text).toContain(`${'a'.repeat(LAST_GOOD_CHARS)}\n…`);
    expect(text).not.toContain('a'.repeat(LAST_GOOD_CHARS + 1));
  });
});
