import { describe, expect, it } from 'vitest';
import { readFrontMatter, rebuildFrontMatter, setFrontMatter } from '../front-matter.js';

describe('readFrontMatter, forgivingly', () => {
  it('reads valid front matter as YAML, without recovering anything', () => {
    const read = readFrontMatter('---\nid: MKT-1\nlabels: [a, b]\n---\n\nBody\n');
    expect(read).toMatchObject({ data: { id: 'MKT-1', labels: ['a', 'b'] }, keys: ['id', 'labels'], recovered: false, strays: [] });
    expect(read.parts).toEqual({ open: '---\n', yaml: 'id: MKT-1\nlabels: [a, b]\n', close: '---\n', body: '\nBody\n' });
  });

  it('reads front matter that is not valid YAML line by line, split at the first colon', () => {
    const read = readFrontMatter(
      [
        '---',
        'id: MKT-1',
        'title: Fix: login page',
        'status: in_progress        # backlog | todo | in_progress',
        "quote: 'it''s'",
        'unclosed: "Call Acme',
        '\tindented: yes',
        'labels:',
        '  - email',
        '  - "launch"',
        'link: https://fernway.example/a:b',
        '# a comment',
        'status doing',
        'estimate: 3',
        '---',
        'Body',
      ].join('\n'),
    );
    expect(read.recovered).toBe(true);
    expect(read.data).toEqual({
      id: 'MKT-1',
      title: 'Fix: login page',
      status: 'in_progress',
      quote: "it's",
      unclosed: 'Call Acme',
      indented: 'yes',
      labels: ['email', 'launch'],
      link: 'https://fernway.example/a:b',
      estimate: 3,
    });
    expect(read.strays).toEqual(['status doing']);
    expect(read.parts.body).toBe('Body');
  });

  it('lets a later line win over an earlier one with the same key', () => {
    expect(readFrontMatter('---\nstatus: todo\nstatus: done\n---\n').data).toEqual({ status: 'done' });
  });

  it('finds front matter without its closing "---": it ends at the first blank line, or a line that is not key: value', () => {
    const blank = readFrontMatter('---\nid: MKT-1\ntitle: Draft\n\nThe body.\n');
    expect(blank).toMatchObject({ data: { id: 'MKT-1', title: 'Draft' }, recovered: true });
    expect(blank.parts).toMatchObject({ close: '', body: '\nThe body.\n' });
    expect(readFrontMatter('---\nid: MKT-1\n# Heading\nText').parts.body).toBe('# Heading\nText');
    // A "---" further down is a rule in the text, not the closing line, when text comes before it.
    const rule = readFrontMatter('---\nid: MKT-1\ntitle: Draft\n\nIntro\n\n---\n\nMore\n');
    expect(rule).toMatchObject({ data: { id: 'MKT-1', title: 'Draft' }, recovered: true, strays: [] });
    expect(rule.parts.body).toBe('\nIntro\n\n---\n\nMore\n');
    // An opening line with nothing that looks like a field after it is a rule, not front matter.
    expect(readFrontMatter('---\nJust notes\n').parts.yaml).toBeNull();
  });

  it('finds front matter without its opening "---" when it has id and a title or status', () => {
    const closed = readFrontMatter('id: MKT-1\ntitle: Draft\n---\n\nBody\n');
    expect(closed).toMatchObject({ data: { id: 'MKT-1', title: 'Draft' }, recovered: true });
    expect(closed.parts).toEqual({ open: '', yaml: 'id: MKT-1\ntitle: Draft\n', close: '---\n', body: '\nBody\n' });
    expect(readFrontMatter('\nid: MKT-1\nstatus: done\n\nBody').parts.body).toBe('\nBody');
    // Text that happens to start with "word: …" is not front matter.
    expect(readFrontMatter('Note: call Acme first.\n\nThen the rest.').parts.yaml).toBeNull();
    expect(readFrontMatter('title: Draft\nstatus: todo\n').parts.yaml).toBeNull();
    // Other files say which keys a front matter needs.
    expect(readFrontMatter('name: Spring\nstatus: planned\n', { unopened: (keys) => keys.has('name') }).recovered).toBe(true);
  });

  it('reads CRLF files, a byte order mark, and front matter that is a list', () => {
    expect(readFrontMatter('﻿---\r\nid: MKT-1\r\n---\r\nBody\r\n')).toMatchObject({ data: { id: 'MKT-1' }, recovered: false });
    expect(readFrontMatter('---\r\ntitle: Fix: it\r\n---\r\n')).toMatchObject({ data: { title: 'Fix: it' }, recovered: true });
    expect(readFrontMatter('---\n- a list\n---\n')).toMatchObject({ data: {}, recovered: true, strays: ['- a list'] });
  });

  it('never fails: empty files, files without front matter, and empty front matter', () => {
    expect(readFrontMatter('')).toMatchObject({ data: {}, recovered: false, parts: { yaml: null, body: '' } });
    expect(readFrontMatter('Just notes.')).toMatchObject({ data: {}, recovered: false, parts: { yaml: null, body: 'Just notes.' } });
    expect(readFrontMatter('---\n---\n')).toMatchObject({ data: {}, recovered: false });
  });
});

describe('writing front matter that read only with recovery', () => {
  it('rewrites it whole, cleanly: keys in order, unknown keys kept, lines it could not read kept as comments', () => {
    const text = '---\ntitle: Fix: login page\nid: MKT-1\nowner_notes: keep me\nstatus doing\n---\n\nBody stays.\n';
    const next = setFrontMatter(text, { status: 'done' }, { order: ['id', 'title', 'status'] });
    expect(next).toBe('---\nid: MKT-1\ntitle: "Fix: login page"\nstatus: done\nowner_notes: keep me\n# status doing\n---\n\nBody stays.\n');
    expect(readFrontMatter(next).recovered).toBe(false);
  });

  it('closes front matter that lost its "---" lines, and keeps line endings', () => {
    expect(setFrontMatter('---\nid: MKT-1\nText right after.\n', { status: 'todo' })).toBe('---\nid: MKT-1\nstatus: todo\n---\n\nText right after.\n');
    expect(setFrontMatter('id: MKT-1\r\nstatus: todo\r\n\r\nBody\r\n', { status: 'done' })).toBe('---\r\nid: MKT-1\r\nstatus: done\r\n---\r\n\r\nBody\r\n');
  });

  it('builds a file around text with no front matter, keeping all of it', () => {
    expect(rebuildFrontMatter(readFrontMatter('Notes\n'), { id: 'MKT-9', title: 'Notes' })).toBe('---\nid: MKT-9\ntitle: Notes\n---\n\nNotes\n');
    expect(rebuildFrontMatter(readFrontMatter(''), { id: 'MKT-9' })).toBe('---\nid: MKT-9\n---\n');
  });

  it('leaves valid front matter to be edited in place', () => {
    const text = '---\nid: MKT-1\nstatus: todo # the column\n---\n';
    expect(setFrontMatter(text, { status: 'done' })).toBe('---\nid: MKT-1\nstatus: done # the column\n---\n');
  });
});
