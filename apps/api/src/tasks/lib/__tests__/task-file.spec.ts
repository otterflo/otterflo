import { describe, expect, it } from 'vitest';
import { parseProjectFile, renderProjectFile, updateProjectFile } from '../project-file.js';
import { readFrontMatter, setFrontMatter, splitFrontMatter } from '../front-matter.js';
import { parseTaskFile, readTaskFileName, renderTaskFile, taskFileName, updateTaskFile } from '../task-file.js';

// The example from docs/specs/tasks-and-projects.md, with a key this API doesn't know.
const SPEC_FILE = `---
id: MKT-12
title: Draft launch emails
status: in_progress        # backlog | todo | in_progress | in_review | done | canceled
priority: high             # urgent | high | medium | low | none
assignee: agent:claude-code # or user:<id>
started_by: user:priya
labels: [email, launch]
due: 2026-12-04
rank: a0V                  # order within its column
estimate: 3 points
---

Write three emails for the spring launch: announcement, reminder, last call.
Use the dates in ../Q4 roadmap.md.
`;

const BODY = SPEC_FILE.slice(SPEC_FILE.indexOf('---\n\n') + 4);

describe('parseTaskFile', () => {
  it('reads the spec example', () => {
    expect(parseTaskFile(SPEC_FILE, 'MKT-12 Draft launch emails.md')).toEqual({
      id: 'MKT-12',
      title: 'Draft launch emails',
      status: 'in_progress',
      priority: 'high',
      assignee: 'agent:claude-code',
      startedBy: 'user:priya',
      labels: ['email', 'launch'],
      due: '2026-12-04',
      rank: 'a0V',
      description: 'Write three emails for the spring launch: announcement, reminder, last call.\nUse the dates in ../Q4 roadmap.md.',
      error: null,
    });
  });

  it('is lenient where it can be, and flags what it cannot read', () => {
    const loose = parseTaskFile('---\nstatus: In Progress\npriority: URGENT\nlabels: email, launch\n---\nBody', 'MKT-3 Loose.md');
    expect(loose).toMatchObject({ id: 'MKT-3', title: 'Loose', status: 'in_progress', priority: 'urgent', labels: ['email', 'launch'], error: null });

    const bad = parseTaskFile('---\nid: twelve\nstatus: doing\nassignee: priya\ndue: next week\nrank: "!!"\n---\n', 'Notes.md');
    expect(bad).toMatchObject({ id: null, title: 'Notes', status: null, assignee: null, due: null, rank: null });
    expect(bad.error).toMatch(/id "twelve" should look like MKT-12/);
    expect(bad.error).toMatch(/status "doing" should be one of backlog/);
    expect(bad.error).toMatch(/assignee "priya" should look like user:<id> or agent:<id>/);
    expect(bad.error).toMatch(/due date "next week"/);

    // Defaults: Todo, no priority.
    expect(parseTaskFile('---\nid: DEV-1\ntitle: Fix the footer\n---\n', 'x.md')).toMatchObject({ status: 'todo', priority: 'none', error: null });
  });

  it('keeps files that do not parse, with an error', () => {
    const broken = parseTaskFile('---\ntitle: [unclosed\n---\nStill here', 'SAL-4 Call Acme.md');
    expect(broken).toMatchObject({ id: 'SAL-4', title: 'Call Acme', description: 'Still here' });
    expect(broken.error).toMatch(/not valid YAML/);
    expect(parseTaskFile('Just notes, no front matter.', 'Ideas.md')).toMatchObject({ id: null, title: 'Ideas', error: expect.stringMatching(/No front matter/) });
    expect(parseTaskFile('---\n- a list\n---\n', 'GEN-1 x.md').error).toMatch(/key: value/);
    expect(parseTaskFile('---\nid: GEN-1\nid: GEN-2\n---\n', 'x.md').error).toMatch(/not valid YAML/);
  });

  it('trims a long run of spaces in the middle of a description quickly', () => {
    // /\s+$/ took seconds on this input (quadratic); a task file is anyone's input.
    const gap = ' '.repeat(160_000);
    const parsed = parseTaskFile(`---\nid: GEN-1\n---\nbefore${gap}after  \n\n`, 'x.md');
    expect(parsed.description).toBe(`before${gap}after`);
  });
});

describe('updateTaskFile', () => {
  it('round-trips: no changes leave the file byte for byte', () => {
    expect(updateTaskFile(SPEC_FILE, {})).toBe(SPEC_FILE);
    expect(updateTaskFile(SPEC_FILE, { status: 'in_progress', labels: ['email', 'launch'] })).toBe(SPEC_FILE);
  });

  it('changes only the values it sets; comments, unknown keys and the body stay', () => {
    const moved = updateTaskFile(SPEC_FILE, { status: 'in_review', rank: 'a0k' });
    expect(moved).toBe(
      SPEC_FILE.replace('status: in_progress        #', 'status: in_review        #').replace('rank: a0V                  #', 'rank: a0k                  #'),
    );
    expect(moved.endsWith(BODY)).toBe(true);
    expect(readFrontMatter(moved).data.estimate).toBe('3 points');
  });

  it('adds, clears and quotes values as YAML needs', () => {
    const next = updateTaskFile(SPEC_FILE, {
      title: 'Fix: the "launch" emails',
      assignee: null,
      labels: ['email', 'needs review'],
      due: null,
      startedBy: 'user:5f3c9a2e-1111-4222-8333-444455556666',
    });
    const parsed = parseTaskFile(next, 'x.md');
    expect(parsed).toMatchObject({
      title: 'Fix: the "launch" emails',
      assignee: null,
      labels: ['email', 'needs review'],
      due: null,
      startedBy: 'user:5f3c9a2e-1111-4222-8333-444455556666',
      error: null,
    });
    expect(next).not.toMatch(/assignee|due:/);
    expect(next).toContain('labels: [email, needs review]\n');
    expect(next).toContain('# order within its column');
    expect(next.endsWith(BODY)).toBe(true);

    // A title that YAML would read as a number stays text.
    expect(parseTaskFile(updateTaskFile(SPEC_FILE, { title: '2026' }), 'x.md').title).toBe('2026');
  });

  it('replaces the description, and only the description', () => {
    const next = updateTaskFile(SPEC_FILE, { description: 'Two emails are enough.' });
    expect(splitFrontMatter(next).yaml).toBe(splitFrontMatter(SPEC_FILE).yaml);
    expect(splitFrontMatter(next).body).toBe('\nTwo emails are enough.\n');
    expect(updateTaskFile(SPEC_FILE, { description: parseTaskFile(SPEC_FILE, 'x').description })).toBe(SPEC_FILE);
  });

  it('re-prints block values it cannot edit in place', () => {
    const block = '---\nid: GEN-2\nlabels:\n  - a\n  - b\ncustom: { keep: true }\n---\nBody\n';
    const next = updateTaskFile(block, { labels: ['c'] });
    expect(parseTaskFile(next, 'x.md')).toMatchObject({ labels: ['c'], error: null });
    expect(readFrontMatter(next).data.custom).toEqual({ keep: true });
    expect(next.endsWith('---\nBody\n')).toBe(true);
  });

  it('writes new files that read back the same', () => {
    const text = renderTaskFile(
      { id: 'MKT-13', title: 'Plan the webinar', status: 'todo', priority: 'medium', assignee: 'user:abc', startedBy: null, labels: ['events'], due: '2026-12-10', rank: 'a1' },
      'Pick a date.\n\nInvite the partners.',
    );
    expect(text).toBe(
      '---\nid: MKT-13\ntitle: Plan the webinar\nstatus: todo\npriority: medium\nassignee: user:abc\nlabels: [events]\ndue: 2026-12-10\nrank: a1\n---\n\nPick a date.\n\nInvite the partners.\n',
    );
    expect(parseTaskFile(text, taskFileName('MKT-13', 'Plan the webinar'))).toMatchObject({ id: 'MKT-13', description: 'Pick a date.\n\nInvite the partners.', error: null });
  });

  it('adds front matter to a file that has none', () => {
    expect(setFrontMatter('Notes\n', { status: 'todo' })).toBe('---\nstatus: todo\n---\n\nNotes\n');
  });
});

describe('task file names', () => {
  it('puts the ID first and keeps names safe for every desktop', () => {
    expect(taskFileName('MKT-12', 'Draft launch emails')).toBe('MKT-12 Draft launch emails.md');
    expect(taskFileName('MKT-12', 'Fix: login/signup?')).toBe('MKT-12 Fix login signup.md');
    expect(taskFileName('MKT-12', '...')).toBe('MKT-12.md');
    expect(taskFileName('MKT-12', 'word '.repeat(40)).length).toBeLessThanOrEqual(90);
    expect(readTaskFileName('MKT-12 Draft launch emails.md')).toEqual({ id: 'MKT-12', title: 'Draft launch emails' });
    expect(readTaskFileName('mkt-7.md')).toEqual({ id: 'MKT-7', title: 'mkt-7' });
    expect(readTaskFileName('Ideas.md')).toEqual({ id: null, title: 'Ideas' });
  });
});

describe('project.md', () => {
  it('reads, writes and updates project files', () => {
    const text = renderProjectFile('Spring launch', { status: 'planned', lead: 'user:abc', targetDate: '2026-12-15' });
    expect(text).toBe('---\nname: Spring launch\nstatus: planned\nlead: user:abc\ntarget_date: 2026-12-15\n---\n');
    expect(parseProjectFile(text)).toEqual({ name: 'Spring launch', status: 'planned', lead: 'user:abc', targetDate: '2026-12-15', error: null });

    const custom = `${text.slice(0, -4)}owner_notes: keep me\n---\n\nWhy this project matters.\n`;
    const next = updateProjectFile(custom, { name: 'Summer launch', status: 'in_progress', lead: null });
    expect(parseProjectFile(next)).toMatchObject({ name: 'Summer launch', status: 'in_progress', lead: null, targetDate: '2026-12-15' });
    expect(next).toContain('owner_notes: keep me\n');
    expect(next.endsWith('---\n\nWhy this project matters.\n')).toBe(true);

    expect(parseProjectFile('---\nstatus: someday\nlead: agent:x\n---\n').error).toMatch(/status "someday".*lead "agent:x"/);
    expect(parseProjectFile('No front matter at all.')).toMatchObject({ status: 'planned', error: null });
  });
});
