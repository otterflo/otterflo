import { describe, expect, it } from 'vitest';
import { parseProjectFile, renderProjectFile, updateProjectFile } from '../project-file.js';
import { readFrontMatter, setFrontMatter, splitFrontMatter } from '../front-matter.js';
import { NO_DETAILS, parseTaskFile, readTaskFileName, renderTaskFile, repairTaskFile, taskFileName, updateTaskFile } from '../task-file.js';

// The example from docs/specs/tasks-and-projects.md, with a key this API doesn't know.
const SPEC_FILE = `---
id: MKT-12
title: Draft launch emails
status: in_progress        # backlog | todo | in_progress | in_review | done | canceled
priority: high             # urgent | high | medium | low | none
assignee: agent:claude-code # or user:<id>
started_by: user:alex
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
      icon: null,
      status: 'in_progress',
      priority: 'high',
      assignee: 'agent:claude-code',
      reviewer: null,
      startedBy: 'user:alex',
      labels: ['email', 'launch'],
      due: '2026-12-04',
      design: null,
      parent: null,
      rank: 'a0V',
      description: 'Write three emails for the spring launch: announcement, reminder, last call.\nUse the dates in ../Q4 roadmap.md.',
      error: null,
      recovered: false,
      unreadable: [],
    });
  });

  it('reads the status by its name in the app too, and by the name it had before', () => {
    for (const written of ['todo', 'To do', 'to-do', 'TO DO', 'Todo']) {
      expect(parseTaskFile(`---\nid: DEV-1\ntitle: Fix the footer\nstatus: ${written}\n---\n`, 'x.md'), written).toMatchObject({ status: 'todo', error: null });
    }
  });

  it('is lenient where it can be, and flags what it cannot read', () => {
    const loose = parseTaskFile('---\nstatus: In Progress\npriority: URGENT\nlabels: email, launch\n---\nBody', 'MKT-3 Loose.md');
    expect(loose).toMatchObject({ id: 'MKT-3', title: 'Loose', status: 'in_progress', priority: 'urgent', labels: ['email', 'launch'], error: null });

    const bad = parseTaskFile('---\nid: twelve\nstatus: doing!\nassignee: alex\ndue: next week\nrank: "!!"\n---\n', 'Notes.md');
    expect(bad).toMatchObject({ id: null, title: 'Notes', status: null, assignee: null, due: null, rank: null, recovered: false });
    expect(bad.unreadable).toEqual(['id', 'status', 'assignee', 'due', 'rank']);
    expect(bad.error).toMatch(/The id "twelve" isn't a task ID\. Write it like MKT-12/);
    expect(bad.error).toMatch(/The status "doing!" isn't one Otterflo knows\. Pick Backlog, To do, In progress, In review, Done or Canceled\./);
    expect(bad.error).toMatch(/Otterflo can't tell who the assignee "alex" is\. Write user:<id> for a person or agent:<id> for an agent/);
    expect(bad.error).toMatch(/The due date "next week" isn't a date Otterflo can read\. Write it like 2026-12-04\./);

    // Defaults: To do, no priority.
    expect(parseTaskFile('---\nid: DEV-1\ntitle: Fix the footer\n---\n', 'x.md')).toMatchObject({ status: 'todo', priority: 'none', error: null });
  });

  it('keeps files it cannot read, with an error and every field unread', () => {
    expect(parseTaskFile('Just notes, no front matter.', 'Ideas.md')).toMatchObject({
      id: null,
      title: 'Ideas',
      status: null,
      description: 'Just notes, no front matter.',
      error: NO_DETAILS,
      recovered: false,
      unreadable: ['id', 'title', 'status', 'priority', 'assignee', 'reviewer', 'startedBy', 'labels', 'due', 'design', 'parent', 'rank'],
    });
    // Front matter that is a list has none of the task's lines: the defaults, read with recovery.
    expect(parseTaskFile('---\n- a list\n---\n', 'GEN-1 x.md')).toMatchObject({ id: 'GEN-1', status: 'todo', error: null, recovered: true });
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
      { id: 'MKT-13', title: 'Plan the webinar', status: 'todo', priority: 'medium', assignee: 'user:abc', reviewer: null, startedBy: null, labels: ['events'], due: '2026-12-10', design: null, parent: null, rank: 'a1' },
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

const NAME = 'MKT-12 Draft launch emails.md';
const descriptionOfSpec = 'Write three emails for the spring launch: announcement, reminder, last call.\nUse the dates in ../Q4 roadmap.md.';

describe('slips people make by hand, read forgivingly', () => {
  // Each slip still reads as the task it was meant to be, with `recovered: true` and no error.
  const slips: Array<[string, string, Record<string, unknown>]> = [
    ['a colon in the title', '---\nid: MKT-12\ntitle: Fix: login page\nstatus: in_progress\n---\nBody', { title: 'Fix: login page', status: 'in_progress' }],
    ['an unclosed quote', '---\nid: MKT-12\ntitle: "Fix the login page\nstatus: todo\n---\nBody', { title: 'Fix the login page', status: 'todo' }],
    ['tab indentation', '---\nid: MKT-12\n\tstatus: done\n\ttitle: Ship it\n---\nBody', { title: 'Ship it', status: 'done' }],
    ['a status word Otterflo spells another way', '---\nid: MKT-12\ntitle: Draft\nstatus: doing\n---\nBody', { status: 'in_progress' }],
    ['a priority word', '---\nid: MKT-12\ntitle: Draft\npriority: P1\n---\nBody', { priority: 'high' }],
    ['the closing "---" deleted', '---\nid: MKT-12\ntitle: Draft\nstatus: done\n\nBody', { title: 'Draft', status: 'done' }],
    ['the opening "---" deleted', 'id: MKT-12\ntitle: Draft\nstatus: done\n---\n\nBody', { title: 'Draft', status: 'done' }],
    ['both "---" lines deleted', 'id: MKT-12\nstatus: done\n\nBody', { title: 'Draft launch emails', status: 'done' }],
    ['CRLF line endings, and a colon', '---\r\nid: MKT-12\r\ntitle: Fix: it\r\nstatus: done\r\n---\r\n\r\nBody\r\n', { title: 'Fix: it', status: 'done' }],
    ['labels as "a, b" in front matter read line by line', '---\nid: MKT-12\ntitle: A: B\nlabels: email, launch\n---\nBody', { labels: ['email', 'launch'] }],
    ['the spec example with a colon in its title', SPEC_FILE.replace('title: Draft launch emails', 'title: Draft: launch emails'), { title: 'Draft: launch emails', status: 'in_progress', priority: 'high', assignee: 'agent:claude-code', rank: 'a0V' }],
  ];
  it.each(slips)('%s', (_slip, text, expected) => {
    const parsed = parseTaskFile(text, NAME);
    expect(parsed).toMatchObject({ id: 'MKT-12', ...expected, error: null, recovered: true, unreadable: [] });
    expect(parsed.description).toBe(text === SPEC_FILE.replace('title: Draft launch emails', 'title: Draft: launch emails') ? descriptionOfSpec : 'Body');
  });

  it('reads every status and priority word in the contract', () => {
    const statuses: Record<string, string> = {
      'In Progress': 'in_progress', 'in-review': 'in_review', IN_PROGRESS: 'in_progress', 'To Do': 'todo',
      doing: 'in_progress', wip: 'in_progress', started: 'in_progress', active: 'in_progress',
      open: 'todo', new: 'todo', planned: 'todo',
      review: 'in_review', reviewing: 'in_review', qa: 'in_review',
      finished: 'done', complete: 'done', completed: 'done', closed: 'done', shipped: 'done',
      icebox: 'backlog', later: 'backlog', someday: 'backlog',
      cancelled: 'canceled', dropped: 'canceled', wontfix: 'canceled', "won't do": 'canceled', 'Won’t do': 'canceled', // spelling: allow
    };
    for (const [word, status] of Object.entries(statuses)) {
      expect(parseTaskFile(`---\nid: MKT-1\nstatus: ${word}\n---\n`, 'x.md'), word).toMatchObject({ status, recovered: true, error: null });
    }
    const priorities: Record<string, string> = { p0: 'urgent', P1: 'high', p2: 'medium', p3: 'low', normal: 'medium', High: 'high' };
    for (const [word, priority] of Object.entries(priorities)) {
      expect(parseTaskFile(`---\nid: MKT-1\npriority: ${word}\n---\n`, 'x.md'), word).toMatchObject({ priority, recovered: true, error: null });
    }
    // Written the way Otterflo spells them: nothing to recover.
    expect(parseTaskFile('---\nid: MKT-1\nstatus: in_review\npriority: low\n---\n', 'x.md').recovered).toBe(false);
  });

  it('reads what it can of files it cannot fully read, and says which field and what to do', () => {
    const empty = parseTaskFile('', NAME);
    expect(empty).toMatchObject({ id: 'MKT-12', title: 'Draft launch emails', status: null, description: '', error: NO_DETAILS });
    const onlyFrontMatter = parseTaskFile('---\nid: MKT-12\ntitle: Draft\n---', NAME);
    expect(onlyFrontMatter).toMatchObject({ title: 'Draft', status: 'todo', description: '', error: null, recovered: false });

    const stray = parseTaskFile('---\nid: MKT-12\ntitle Fix the login page\nstatus: done\n---\n', NAME);
    expect(stray).toMatchObject({ title: 'Draft launch emails', status: 'done', recovered: true, unreadable: ['title'] });
    expect(stray.error).toBe('Otterflo can\'t read the line "title Fix the login page". Put a colon after title, as in "title: Draft launch emails".');
    // A line that isn't key: value is no problem when it holds no field Otterflo reads.
    expect(parseTaskFile('---\nid: MKT-12\njust a note\n---\n', NAME)).toMatchObject({ error: null, recovered: true });

    expect(parseTaskFile('---\nid: MKT-12\nstatus: doing!\n---\n', NAME).error).toBe(
      'The status "doing!" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.',
    );
    expect(parseTaskFile('---\ntitle: Draft\n---\n', 'Notes.md')).toMatchObject({ id: null, unreadable: ['id'], error: 'This task has no id. Add a line such as "id: MKT-12".' });
    expect(parseTaskFile('---\nid: MKT-12\ntitle: [a, b]\n---\n', NAME)).toMatchObject({ title: 'Draft launch emails', unreadable: ['title'] });
  });

  it('never says YAML, front matter, mapping or scalar to the person who has to fix the file', () => {
    const files = [
      '',
      'Just notes',
      '---\nid: twelve\ntitle: [a]\nstatus: doing!\npriority: asap\nassignee: alex\nstarted_by: x\nlabels: { a: 1 }\ndue: soon\nrank: "!!"\n---\n',
      '---\nstatus doing\npriority high\nlabels email\n---\n',
      '---\n- a list\n---\n',
    ];
    for (const text of files) {
      const { error } = parseTaskFile(text, 'Notes.md');
      expect(error, text).toBeTruthy();
      expect(error, text).not.toMatch(/yaml|front matter|frontmatter|mapping|scalar/i);
    }
    expect(parseProjectFile('---\nstatus: someday\nlead: agent:x\ntarget_date: soon\nstatus2 x\n---\n').error).not.toMatch(/yaml|front matter|mapping|scalar/i);
  });
});

describe('changing a file that read only with recovery', () => {
  const broken = '---\ntitle: Fix: login page\nid: MKT-12\nstatus: doing   # moved by hand\nowner_notes: keep me\nassignee: user:abc\n---\n\nBody stays, byte for byte.\n';

  it('rewrites the whole front matter cleanly, with every value read', () => {
    const next = updateTaskFile(broken, { priority: 'high' }, NAME);
    expect(next).toBe(
      '---\nid: MKT-12\ntitle: "Fix: login page"\nstatus: in_progress\npriority: high\nassignee: user:abc\nowner_notes: keep me\n---\n\nBody stays, byte for byte.\n',
    );
    expect(parseTaskFile(next, NAME)).toMatchObject({ title: 'Fix: login page', status: 'in_progress', priority: 'high', error: null, recovered: false });
  });

  it('clears fields, changes the description, and leaves the file alone when nothing changes', () => {
    expect(updateTaskFile(broken, { assignee: null }, NAME)).not.toContain('assignee');
    expect(updateTaskFile(broken, { title: 'Fix: login page', status: 'in_progress' }, NAME)).toBe(broken);
    const described = updateTaskFile('---\nid: MKT-12\ntitle: Draft\n\nOld body\n', { description: 'New body' }, NAME);
    expect(described).toBe('---\nid: MKT-12\ntitle: Draft\n---\n\nNew body\n');
  });

  it('edits valid front matter in place, writing a recovered status the way Otterflo spells it', () => {
    const text = '---\nid: MKT-12\nstatus: Doing # by hand\npriority: low\n---\nBody\n';
    expect(updateTaskFile(text, { priority: 'high' }, NAME)).toBe('---\nid: MKT-12\nstatus: in_progress # by hand\npriority: high\n---\nBody\n');
  });

  it('keeps a value it cannot read when the change is to another field', () => {
    const next = updateTaskFile('---\nid: MKT-12\ntitle: A: B\ndue: next week\n---\n', { status: 'done' }, NAME);
    expect(next).toContain('due: next week\n');
    expect(parseTaskFile(next, NAME)).toMatchObject({ status: 'done', due: null, unreadable: ['due'], recovered: false });
  });
});

describe('the keys reviewer and design (contracts/design.md, "Design requests")', () => {
  it('reads them, and leaves a bad value unread with a plain-words error', () => {
    const good = parseTaskFile('---\nid: MKT-31\ntitle: Social posts\nreviewer: user:alex\ndesign: Marketing/Spring launch/social-posts.design/\n---\n', 'MKT-31 Social posts.md');
    expect(good).toMatchObject({ reviewer: 'user:alex', design: '/Marketing/Spring launch/social-posts.design', error: null, unreadable: [] });
    const bad = parseTaskFile('---\nid: MKT-31\ntitle: Social posts\nreviewer: agent:claude-code\ndesign: posts.md\n---\n', 'MKT-31 Social posts.md');
    expect(bad).toMatchObject({ title: 'Social posts', status: 'todo', reviewer: null, design: null, unreadable: ['reviewer', 'design'] });
    expect(bad.error).toMatch(/the reviewer "agent:claude-code"/);
    expect(bad.error).toMatch(/"posts\.md" isn't the path of a design/);
    expect(parseTaskFile('---\nid: MKT-31\nreviewer user:alex\n---\n', 'x.md').unreadable).toEqual(['reviewer']);
  });

  it('writes them in place, in their order, and clears them', () => {
    const text = renderTaskFile(
      { id: 'MKT-31', title: 'Social posts', status: 'todo', priority: 'none', assignee: null, reviewer: 'user:alex', startedBy: null, labels: [], due: null, design: '/Marketing/a.design', parent: null, rank: 'a0' },
    );
    expect(text).toBe('---\nid: MKT-31\ntitle: Social posts\nstatus: todo\npriority: none\nreviewer: user:alex\ndesign: /Marketing/a.design\nrank: a0\n---\n');
    const changed = updateTaskFile(text, { reviewer: 'user:dana', design: null });
    expect(changed).toBe('---\nid: MKT-31\ntitle: Social posts\nstatus: todo\npriority: none\nreviewer: user:dana\nrank: a0\n---\n');
    expect(updateTaskFile('---\nid: MKT-31\ntitle: Social posts\n---\n', { design: '/Marketing/a.design' })).toBe('---\nid: MKT-31\ntitle: Social posts\ndesign: /Marketing/a.design\n---\n');
  });
});

describe('the parent key', () => {
  it('reads a task ID, in its plain form, and says what to do with anything else', () => {
    expect(parseTaskFile('---\nid: DEV-13\ntitle: Pricing table\nparent: dev-12\n---\n', 'DEV-13 Pricing table.md')).toMatchObject({ parent: 'DEV-12', error: null, unreadable: [] });
    const bad = parseTaskFile('---\nid: DEV-13\ntitle: Pricing table\nparent: the pricing page\n---\n', 'DEV-13 Pricing table.md');
    expect(bad).toMatchObject({ parent: null, unreadable: ['parent'] });
    expect(bad.error).toBe('The parent "the pricing page" isn\'t a task ID. Write it like DEV-12, or remove the line.');
    expect(parseTaskFile('---\nid: DEV-13\nparent DEV-12\n---\n', 'x.md').unreadable).toEqual(['parent']);
    expect(parseTaskFile('---\nid: DEV-13\n---\n', 'x.md').parent).toBeNull();
  });

  it('writes it after design and before rank, changes and clears it in place, and keeps it in a repair', () => {
    const text = renderTaskFile({
      id: 'DEV-13',
      title: 'Pricing table',
      status: 'todo',
      priority: 'none',
      assignee: null,
      reviewer: null,
      startedBy: null,
      labels: [],
      due: null,
      design: '/Engineering/a.design',
      parent: 'DEV-12',
      rank: 'a0',
    });
    expect(text).toBe('---\nid: DEV-13\ntitle: Pricing table\nstatus: todo\npriority: none\ndesign: /Engineering/a.design\nparent: DEV-12\nrank: a0\n---\n');
    expect(parseTaskFile(text, 'DEV-13 Pricing table.md')).toMatchObject({ parent: 'DEV-12', error: null });
    expect(updateTaskFile(text, { parent: 'DEV-14' })).toBe(text.replace('parent: DEV-12', 'parent: DEV-14'));
    expect(updateTaskFile(text, { parent: null })).toBe(text.replace('parent: DEV-12\n', ''));
    // A change that changes nothing writes nothing.
    expect(updateTaskFile(text, { parent: 'DEV-12' })).toBe(text);
    const repaired = repairTaskFile('---\nstatus: doing!\nparent: DEV-12\n---\n', {
      ...parseTaskFile(text, 'DEV-13 Pricing table.md'),
      id: 'DEV-13',
    });
    expect(repaired).toBe('---\nid: DEV-13\ntitle: Pricing table\nstatus: todo\npriority: none\ndesign: /Engineering/a.design\nparent: DEV-12\nrank: a0\n---\n');
  });
});

describe('repairTaskFile', () => {
  const fields = { id: 'MKT-12', title: 'Draft launch emails', status: 'in_progress' as const, priority: 'none' as const, assignee: null, reviewer: null, startedBy: null, labels: ['email'], due: null, design: null, parent: null, rank: 'a0' };

  it('rebuilds the front matter in order, keeping unknown keys, unreadable lines as comments, and the rest of the file', () => {
    const text = '---\nstatus: doing!\nowner_notes: keep me\ntitle Draft\n---\n\n# Plan\n\nKeep --- this.\n';
    expect(repairTaskFile(text, fields)).toBe(
      '---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\npriority: none\nlabels: [email]\nrank: a0\nowner_notes: keep me\n# title Draft\n---\n\n# Plan\n\nKeep --- this.\n',
    );
  });

  it('keeps all of a file without front matter as its description', () => {
    const repaired = repairTaskFile('Notes from the call.\n', { ...fields, labels: [], rank: null });
    expect(repaired).toBe('---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\npriority: none\n---\n\nNotes from the call.\n');
    expect(parseTaskFile(repaired, 'Notes.md')).toMatchObject({ id: 'MKT-12', description: 'Notes from the call.', error: null, recovered: false });
  });
});

describe('task file names', () => {
  it('puts the ID first and keeps names safe for every desktop', () => {
    expect(taskFileName('MKT-12', 'Draft launch emails')).toBe('MKT-12 Draft launch emails.md');
    expect(taskFileName('MKT-12', 'Fix: login/signup?')).toBe('MKT-12 Fix login signup.md');
    expect(taskFileName('MKT-12', '...')).toBe('MKT-12.md');
    // A title that ends in a file's name: one ".md", not two.
    expect(taskFileName('GEN-1', 'Count words in /General/Welcome.md')).toBe('GEN-1 Count words in General Welcome.md');
    expect(taskFileName('GEN-2', 'Review notes.MD.md')).toBe('GEN-2 Review notes.md');
    expect(taskFileName('GEN-3', '.md')).toBe('GEN-3.md');
    expect(taskFileName('GEN-4', 'Ship the markdown')).toBe('GEN-4 Ship the markdown.md');
    expect(taskFileName('MKT-12', 'word '.repeat(40)).length).toBeLessThanOrEqual(90);
    expect(readTaskFileName('MKT-12 Draft launch emails.md')).toEqual({ id: 'MKT-12', title: 'Draft launch emails' });
    expect(readTaskFileName('mkt-7.md')).toEqual({ id: 'MKT-7', title: 'mkt-7' });
    expect(readTaskFileName('Ideas.md')).toEqual({ id: null, title: 'Ideas' });
    // Any spaces after the ID, a tab or a line break too; then a title of one line.
    expect(readTaskFileName('DEV-3\tFix the login.md')).toEqual({ id: 'DEV-3', title: 'Fix the login' });
    expect(readTaskFileName('DEV-3\n Fix.md')).toEqual({ id: 'DEV-3', title: 'Fix' });
    expect(readTaskFileName('DEV-3x Fix.md')).toEqual({ id: null, title: 'DEV-3x Fix' });
    expect(readTaskFileName('DEV-3 Fix\nthe login.md')).toEqual({ id: null, title: 'DEV-3 Fix\nthe login' });
    expect(readTaskFileName('DEV-1234567890 Fix.md')).toEqual({ id: null, title: 'DEV-1234567890 Fix' });
    // A long run of tabs reads at once.
    const started = Date.now();
    expect(readTaskFileName(`DEV-3${'\t'.repeat(100_000)}x\ny.md`).id).toBeNull();
    expect(readTaskFileName(`DEV-3${'\t'.repeat(100_000)}x.md`)).toEqual({ id: 'DEV-3', title: 'x' });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('project.md', () => {
  it('reads, writes and updates project files', () => {
    const text = renderProjectFile('Spring launch', { status: 'planned', lead: 'user:abc', targetDate: '2026-12-15' });
    expect(text).toBe('---\nname: Spring launch\nstatus: planned\nlead: user:abc\ntarget_date: 2026-12-15\n---\n');
    expect(parseProjectFile(text)).toEqual({ name: 'Spring launch', icon: null, status: 'planned', lead: 'user:abc', targetDate: '2026-12-15', error: null });

    const custom = `${text.slice(0, -4)}owner_notes: keep me\n---\n\nWhy this project matters.\n`;
    const next = updateProjectFile(custom, { name: 'Summer launch', status: 'in_progress', lead: null });
    expect(parseProjectFile(next)).toMatchObject({ name: 'Summer launch', status: 'in_progress', lead: null, targetDate: '2026-12-15' });
    expect(next).toContain('owner_notes: keep me\n');
    expect(next.endsWith('---\n\nWhy this project matters.\n')).toBe(true);

    expect(parseProjectFile('---\nstatus: someday\nlead: agent:x\n---\n').error).toMatch(/status "someday" isn't one Otterflo knows.*lead "agent:x"/);
    expect(parseProjectFile('No front matter at all.')).toMatchObject({ status: 'planned', error: null });
  });

  it('reads project.md as forgivingly as a task file, and rewrites it cleanly when it changes', () => {
    expect(parseProjectFile('---\nname: Launch: spring\nstatus: In Progress\n---\n')).toMatchObject({ name: 'Launch: spring', status: 'in_progress', error: null });
    expect(parseProjectFile('name: Spring launch\nstatus: paused\n\nWhy.')).toMatchObject({ status: 'paused', error: null });
    expect(parseProjectFile('---\nname: Spring launch\nstatus paused\n---\n')).toMatchObject({ status: null, error: expect.stringMatching(/the line "status paused"/) });
    const next = updateProjectFile('---\nname: Launch: spring\nnotes: keep\n---\nWhy.\n', { status: 'completed' });
    expect(next).toBe('---\nname: "Launch: spring"\nstatus: completed\nnotes: keep\n---\nWhy.\n');
  });
});

describe('icons in task files and project.md (contracts/icons-and-design-links.md)', () => {
  it('reads an icon, and a value that is not one as none, never as an error', () => {
    expect(parseTaskFile('---\nid: MKT-1\ntitle: A\nicon: 📣\n---\n', 'MKT-1 A.md')).toMatchObject({ icon: '📣', error: null });
    expect(parseTaskFile('---\nid: MKT-1\ntitle: A\nicon: icon:star:red\n---\n', 'MKT-1 A.md')).toMatchObject({ icon: 'icon:star:red', error: null });
    expect(parseTaskFile('---\nid: MKT-1\ntitle: A\nicon: hello\n---\n', 'MKT-1 A.md')).toMatchObject({ icon: null, error: null, recovered: false });
    expect(parseProjectFile('---\nname: Spring\nicon: 🌱\n---\n')).toMatchObject({ icon: '🌱', error: null });
    expect(parseProjectFile('---\nname: Spring\nicon: [1, 2]\n---\n')).toMatchObject({ icon: null, error: null });
  });

  it('adds an icon line without touching the others (after the title in a new file), and removes it with null', () => {
    const text = '---\nid: MKT-1\ntitle: A\nstatus: todo\nnotes: keep\n---\n\nBody.\n';
    const set = updateTaskFile(text, { icon: '🎄' }, 'MKT-1 A.md');
    expect(set).toBe('---\nid: MKT-1\ntitle: A\nstatus: todo\nnotes: keep\nicon: 🎄\n---\n\nBody.\n');
    expect(updateTaskFile(set, { icon: null }, 'MKT-1 A.md')).toBe(text);
    expect(updateTaskFile(set, { icon: '🎄' }, 'MKT-1 A.md')).toBe(set);
    expect(renderTaskFile({ id: 'MKT-2', title: 'B', icon: 'icon:star:red', status: 'todo', priority: 'none', assignee: null, reviewer: null, startedBy: null, labels: [], due: null, design: null, parent: null, rank: null })).toContain(
      'title: B\nicon: icon:star:red\nstatus: todo',
    );
    const project = updateProjectFile('---\nname: Spring\nstatus: planned\n---\n', { icon: '🌱' });
    expect(project).toBe('---\nname: Spring\nstatus: planned\nicon: 🌱\n---\n');
    expect(updateProjectFile(project, { icon: null })).toBe('---\nname: Spring\nstatus: planned\n---\n');
  });

  it('keeps an icon when a recovered file is rewritten or repaired', () => {
    const recovered = '---\nid: MKT-1\ntitle: Fix: login\nicon: 🔥\nstatus: doing\n---\n';
    const next = updateTaskFile(recovered, { priority: 'high' }, 'MKT-1 Fix.md');
    expect(parseTaskFile(next, 'MKT-1 Fix.md')).toMatchObject({ icon: '🔥', priority: 'high', status: 'in_progress' });
    const parsed = parseTaskFile(recovered, 'MKT-1 Fix.md');
    expect(parseTaskFile(repairTaskFile(recovered, { ...parsed, id: 'MKT-1' }), 'MKT-1 Fix.md').icon).toBe('🔥');
  });
});
