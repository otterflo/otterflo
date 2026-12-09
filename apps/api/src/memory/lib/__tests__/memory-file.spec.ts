import { describe, expect, it } from 'vitest';
import { derivedId } from '../memory-ids.js';
import { type AdoptInfo, applyMemoryEdits, factLine, MemoryEditError, newMemoryFileText, parseMemoryFile, renderFactLine, type WriteOptions } from '../memory-file.js';
import { HEADER_COMMENT, HEADER_TITLE } from '../memory-limits.js';

const FERNWAY = `# What Otterflo remembers

${HEADER_COMMENT}

- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 source=run:0193f2aa kind=date replaces=m_9d1x7e4t2b -->
- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. <!-- id=m_8f3k2q9x0a since=2026-11-20 source=comment:0193b7d1 confirmedBy=user:u_51c kind=routine -->
- Paid social pushes Trail, billed yearly.

## Past

- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 until=2026-12-08 source=file:4f0e2a77@1 confirmedBy=user:u_8d2 kind=date -->
`;

const TODAY = '2026-12-08';
const noAdopt: WriteOptions = { today: TODAY, adopt: () => null };
/** Adopts every fact with an id made from its text's derived id. */
const adoptAll = (ids: Record<string, string> = {}): WriteOptions => ({
  today: TODAY,
  adopt: (fact): AdoptInfo => ({ id: ids[fact.id] ?? 'm_adopted00', since: '2026-12-01', source: 'file:node@3', confirmedBy: ['user:u_1'] }),
});

describe('parseMemoryFile', () => {
  it('reads the spec example: current facts, Past, metadata, and a line without a comment', () => {
    const { facts, pastLine } = parseMemoryFile(FERNWAY);
    expect(facts.map((fact) => [fact.section, fact.text])).toEqual([
      ['current', 'Launch day is December 29, 2026.'],
      ['current', 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.'],
      ['current', 'Paid social pushes Trail, billed yearly.'],
      ['past', 'Launch day is December 15, 2026.'],
    ]);
    expect(pastLine).toBe(8);
    const [launch, dana, social, old] = facts;
    expect(launch!.meta).toMatchObject({ id: 'm_7q2x9k4d1w', since: '2026-12-08', until: null, source: 'run:0193f2aa', kind: 'date', replaces: 'm_9d1x7e4t2b', confirmedBy: [] });
    expect(launch!.adopted).toBe(true);
    expect(dana!.meta.confirmedBy).toEqual(['user:u_51c']);
    expect(dana!.meta.kind).toBe('routine');
    expect(social!.hasComment).toBe(false);
    expect(social!.adopted).toBe(false);
    expect(social!.id).toBe(derivedId('Paid social pushes Trail, billed yearly.', 0));
    expect(old!.meta.until).toBe('2026-12-08');
    expect(facts.map((fact) => fact.ordinal)).toEqual([0, 1, 2, 3]);
    expect([launch!.startLine, launch!.endLine]).toEqual([4, 5]);
  });

  it('leaves out headings, blank lines, lone comments, tables, rules, code fences and empty list items', () => {
    const text = [
      '# Notes',
      '<!-- just a note -->',
      '<!-- a comment',
      'over two lines -->',
      '| Who | When |',
      '|---|---|',
      '| Dana | Friday |',
      '---',
      '***',
      '```',
      '- not a fact',
      '## Past',
      '```',
      '~~~md',
      'also not',
      '~~~',
      '- ',
      '- [ ]',
      '* Starred fact',
      '+ Plus fact',
      '1. Numbered fact',
      '2) Other numbered fact',
      '- [ ] Unchecked fact',
      '- [x] Checked fact',
      'A paragraph fact',
    ].join('\n');
    const { facts, pastLine } = parseMemoryFile(text);
    expect(facts.map((fact) => fact.text)).toEqual(['Starred fact', 'Plus fact', 'Numbered fact', 'Other numbered fact', 'Unchecked fact', 'Checked fact', 'A paragraph fact']);
    // The Past heading inside the fence isn't one.
    expect(pastLine).toBeNull();
    expect(facts.every((fact) => fact.section === 'current')).toBe(true);
  });

  it('joins an indented line under a list item to its fact, but not a nested item or a line after a paragraph', () => {
    const text = '- Jordan approves anything public\n  before it goes out. <!-- id=m_2c7w5n1r8e since=2026-11-04 -->\n  - A nested item\nA paragraph\n  indented after it\n';
    const { facts } = parseMemoryFile(text);
    expect(facts.map((fact) => [fact.text, fact.startLine, fact.endLine])).toEqual([
      ['Jordan approves anything public before it goes out.', 0, 2],
      ['A nested item', 2, 3],
      ['A paragraph', 3, 4],
      ['indented after it', 4, 5],
    ]);
    expect(facts[0]!.meta.id).toBe('m_2c7w5n1r8e');
  });

  it('reads the last comment on the line as the metadata, and a broken one for the pairs it has', () => {
    const text = [
      '- Uses <!-- a note --> two comments <!-- id=m_aaaaaaaaaa since=2026-01-02 -->',
      '- Broken comment <!-- id=m_bbbbbbbbbb since=2026-02-03 oops kind=decision',
      '- Bad values <!-- id=m_ccc since=2026-02-30 until=soon kind=whatever hidden=1 shareTo=team:t1 custom=keep -->',
    ].join('\n');
    const [first, broken, bad] = parseMemoryFile(text).facts;
    expect(first!.text).toBe('Uses <!-- a note --> two comments');
    expect(first!.meta.id).toBe('m_aaaaaaaaaa');
    expect(broken!.text).toBe('Broken comment');
    expect(broken!.meta).toMatchObject({ id: 'm_bbbbbbbbbb', since: '2026-02-03', kind: 'decision' });
    expect(bad!.meta).toMatchObject({ id: null, since: null, until: null, kind: null, hidden: true, shareTo: 'team:t1' });
    expect(bad!.meta.pairs).toContainEqual(['custom', 'keep']);
    expect(bad!.adopted).toBe(false);
  });

  it('keeps an id for the first line holding it: a copy reads as a fact without one', () => {
    const line = '- Same id <!-- id=m_dddddddddd since=2026-01-01 -->';
    const [first, copy] = parseMemoryFile(`${line}\n${line}\n`).facts;
    expect(first!.id).toBe('m_dddddddddd');
    expect(first!.adopted).toBe(true);
    expect(copy!.adopted).toBe(false);
    expect(copy!.id).toBe(derivedId('Same id', 0));
  });

  it('tells apart the same text written twice without comments', () => {
    const [a, b] = parseMemoryFile('- Twice\n- twice!\n').facts;
    expect(a!.id).toBe(derivedId('Twice', 0));
    expect(b!.id).toBe(derivedId('twice!', 1));
    expect(a!.id).not.toBe(b!.id);
  });

  it('runs Past to the next heading of the same level or higher, in any case, levels 1 to 3', () => {
    const text = '# Title\n- a\n## PAST\n- b\n### Older\n- c\n## Other\n- d\n#### past\n- e\n';
    const facts = parseMemoryFile(text).facts;
    expect(facts.map((fact) => fact.section)).toEqual(['current', 'past', 'past', 'current', 'current']);
  });

  it('reads a heading with a closing run of #s or spaces around it, and a long line of tabs quickly', () => {
    // `##Past`, with no space after the #s, is text, not a heading.
    const text = '# Title\n- a\n##   Past ##  \n- b\n## ##\n- c\n##Past\n- d\n';
    expect(parseMemoryFile(text).facts.map((fact) => [fact.text, fact.section])).toEqual([
      ['a', 'current'],
      ['b', 'past'],
      ['c', 'current'],
      ['##Past', 'current'],
      ['d', 'current'],
    ]);
    const started = Date.now();
    parseMemoryFile(`#${'\t'.repeat(100_000)}x\n- a\n`);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('renderFactLine', () => {
  it('writes the keys in the spec order and leaves empty ones out', () => {
    expect(
      renderFactLine({
        id: 'm_0b6t2r9wqm',
        text: 'Hearth & Co. wants the holiday drop’s emails sent before 9 a.m. Eastern.',
        since: '2026-12-07',
        source: 'chat:c1/m1',
        kind: 'decision',
        shareTo: 'team:9e2a41b7',
        hidden: true,
        confirmedBy: ['user:a', 'user:b'],
        replaces: null,
      }),
    ).toBe(
      '- Hearth & Co. wants the holiday drop’s emails sent before 9 a.m. Eastern. <!-- id=m_0b6t2r9wqm since=2026-12-07 source=chat:c1/m1 confirmedBy=user:a,user:b kind=decision shareTo=team:9e2a41b7 hidden=1 -->',
    );
    expect(renderFactLine({ id: 'm_1111111111', text: 'One\nline', since: '2026-01-01' })).toBe('- One line <!-- id=m_1111111111 since=2026-01-01 -->');
  });
});

describe('applyMemoryEdits', () => {
  const fact = (id: string, text: string, extra: object = {}) => ({ id, text, since: TODAY, source: 'run:r1', kind: 'fact' as const, ...extra });

  it('starts an empty file as a new one, with the fact after the header', () => {
    const { text } = applyMemoryEdits('', [{ op: 'add', fact: fact('m_4hd8s0v3ka', 'Alex wants weekly updates as three bullets, no tables.') }], noAdopt);
    expect(text).toBe(`${newMemoryFileText()}\n- Alex wants weekly updates as three bullets, no tables. <!-- id=m_4hd8s0v3ka since=2026-12-08 source=run:r1 kind=fact -->\n`);
    expect(newMemoryFileText()).toBe(`${HEADER_TITLE}\n\n${HEADER_COMMENT}\n`);
  });

  it('adds at the end of the current facts, before Past, changing nothing else', () => {
    const { text } = applyMemoryEdits(FERNWAY, [{ op: 'add', fact: fact('m_eeeeeeeeee', 'Captions use sentence case.') }], { ...adoptAll(), adopt: () => null });
    const lines = text.split('\n');
    expect(lines[7]).toBe('- Captions use sentence case. <!-- id=m_eeeeeeeeee since=2026-12-08 source=run:r1 kind=fact -->');
    // Everything else as it was.
    expect([...lines.slice(0, 7), ...lines.slice(8)].join('\n')).toBe(FERNWAY);
  });

  it('adopts only the facts read without an id, and only adds their comment', () => {
    const { text } = applyMemoryEdits(FERNWAY, [], adoptAll({ [derivedId('Paid social pushes Trail, billed yearly.', 0)]: 'm_ffffffffff' }));
    expect(text).toBe(
      FERNWAY.replace(
        '- Paid social pushes Trail, billed yearly.',
        '- Paid social pushes Trail, billed yearly. <!-- id=m_ffffffffff since=2026-12-01 source=file:node@3 confirmedBy=user:u_1 -->',
      ),
    );
  });

  it('gives a copied id a new one when adopting, and keeps unknown keys in place', () => {
    const text = '- First <!-- id=m_dddddddddd since=2026-01-01 -->\n- Copy <!-- id=m_dddddddddd since=2026-01-01 custom=x kind=fact -->\n';
    const out = applyMemoryEdits(text, [], adoptAll({ [derivedId('Copy', 0)]: 'm_gggggggggg' })).text;
    expect(out).toBe('- First <!-- id=m_dddddddddd since=2026-01-01 -->\n- Copy <!-- id=m_gggggggggg since=2026-01-01 source=file:node@3 confirmedBy=user:u_1 custom=x kind=fact -->\n');
    // An adopt that names an id already taken gets a new random one.
    const again = applyMemoryEdits(text, [], adoptAll({ [derivedId('Copy', 0)]: 'm_dddddddddd' })).text;
    const ids = parseMemoryFile(again).facts.map((fact) => fact.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => id.startsWith('m_'))).toBe(true);
  });

  it('keeps a byte order mark, CRLF line endings and a missing final newline', () => {
    const text = '﻿# What Otterflo remembers\r\n\r\n- One <!-- id=m_1111111111 since=2026-01-01 -->\r\n- Two <!-- id=m_2222222222 since=2026-01-01 -->';
    const added = applyMemoryEdits(text, [{ op: 'add', fact: fact('m_3333333333', 'Three') }], noAdopt).text;
    expect(added).toBe(
      '﻿# What Otterflo remembers\r\n\r\n- One <!-- id=m_1111111111 since=2026-01-01 -->\r\n- Two <!-- id=m_2222222222 since=2026-01-01 -->\r\n- Three <!-- id=m_3333333333 since=2026-12-08 source=run:r1 kind=fact -->',
    );
    const removed = applyMemoryEdits(text, [{ op: 'remove', id: 'm_2222222222' }], noAdopt).text;
    expect(removed).toBe('﻿# What Otterflo remembers\r\n\r\n- One <!-- id=m_1111111111 since=2026-01-01 -->');
    // Reading never writes: no edits and nothing to adopt is the same bytes.
    expect(applyMemoryEdits(text, [], noAdopt).text).toBe(text);
  });

  it('replaces a fact: the old one to the top of Past with until, the new one at the end of the current facts', () => {
    const { text } = applyMemoryEdits(
      FERNWAY,
      [
        { op: 'toPast', id: 'm_8f3k2q9x0a', until: TODAY },
        { op: 'add', fact: fact('m_hhhhhhhhhh', 'Dana Brooks reviews on Thursdays.', { replaces: 'm_8f3k2q9x0a' }) },
      ],
      noAdopt,
    );
    const facts = parseMemoryFile(text).facts;
    expect(facts.map((item) => [item.section, item.id])).toEqual([
      ['current', 'm_7q2x9k4d1w'],
      ['current', derivedId('Paid social pushes Trail, billed yearly.', 0)],
      ['current', 'm_hhhhhhhhhh'],
      ['past', 'm_8f3k2q9x0a'],
      ['past', 'm_9d1x7e4t2b'],
    ]);
    expect(facts[3]!.meta.until).toBe(TODAY);
    expect(facts[2]!.meta.replaces).toBe('m_8f3k2q9x0a');
    expect(text).toContain('<!-- id=m_8f3k2q9x0a since=2026-11-20 until=2026-12-08 source=comment:0193b7d1 confirmedBy=user:u_51c kind=routine -->');
  });

  it('makes ## Past at the end, after a blank line, when first needed', () => {
    const text = '# What Otterflo remembers\n\n- Old fact <!-- id=m_1111111111 since=2026-01-01 -->\n- Kept <!-- id=m_2222222222 since=2026-01-01 -->\n';
    const out = applyMemoryEdits(text, [{ op: 'toPast', id: 'm_1111111111', until: '2026-12-01' }], noAdopt).text;
    expect(out).toBe('# What Otterflo remembers\n\n- Kept <!-- id=m_2222222222 since=2026-01-01 -->\n\n## Past\n\n- Old fact <!-- id=m_1111111111 since=2026-01-01 until=2026-12-01 -->\n');
    // And back: Past stays, its fact goes to the end of the current facts without until.
    const back = applyMemoryEdits(out, [{ op: 'toCurrent', id: 'm_1111111111' }], noAdopt).text;
    expect(back).toBe('# What Otterflo remembers\n\n- Kept <!-- id=m_2222222222 since=2026-01-01 -->\n- Old fact <!-- id=m_1111111111 since=2026-01-01 -->\n\n## Past\n\n');
  });

  it('adds before Past when there are no current facts', () => {
    const text = '# What Otterflo remembers\n\n## Past\n\n- Gone <!-- id=m_1111111111 since=2026-01-01 until=2026-02-01 -->\n';
    const out = applyMemoryEdits(text, [{ op: 'add', fact: fact('m_2222222222', 'New') }], noAdopt).text;
    expect(out).toBe(
      '# What Otterflo remembers\n\n- New <!-- id=m_2222222222 since=2026-12-08 source=run:r1 kind=fact -->\n\n## Past\n\n- Gone <!-- id=m_1111111111 since=2026-01-01 until=2026-02-01 -->\n',
    );
  });

  it('edits words in place with the same id, and confirms, sets kind and since', () => {
    const { text } = applyMemoryEdits(
      FERNWAY,
      [
        { op: 'edit', id: 'm_7q2x9k4d1w', text: 'Launch day is Tuesday, December 29, 2026.' },
        { op: 'edit', id: 'm_7q2x9k4d1w', addConfirmedBy: 'user:u_sam', kind: 'decision', since: '2026-12-07' },
      ],
      noAdopt,
    );
    const lines = text.split('\n');
    expect(lines[4]).toBe('- Launch day is Tuesday, December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-07 source=run:0193f2aa confirmedBy=user:u_sam kind=decision replaces=m_9d1x7e4t2b -->');
    expect([...lines.slice(0, 4), ...lines.slice(5)].join('\n')).toBe(FERNWAY.split('\n').filter((_, i) => i !== 4).join('\n'));
    // A second confirm by the same person adds nothing.
    const again = applyMemoryEdits(text, [{ op: 'edit', id: 'm_7q2x9k4d1w', addConfirmedBy: 'user:u_sam' }], noAdopt).text;
    expect(again).toBe(text);
  });

  it('edits a fact read without an id, found by its derived id, and keeps its list marker', () => {
    const text = '* Hand written\n';
    const id = derivedId('Hand written', 0);
    const out = applyMemoryEdits(text, [{ op: 'edit', id, text: 'Hand written, then edited' }], adoptAll({ [id]: 'm_kkkkkkkkkk' })).text;
    expect(out).toBe('* Hand written, then edited <!-- id=m_kkkkkkkkkk since=2026-12-01 source=file:node@3 confirmedBy=user:u_1 -->\n');
  });

  it('removes a fact and its continuation lines only', () => {
    const text = '- Keep me\n- Two lines\n  of one fact <!-- id=m_1111111111 since=2026-01-01 -->\n\nA note paragraph? no, a fact.\n';
    const out = applyMemoryEdits(text, [{ op: 'remove', id: 'm_1111111111' }], noAdopt).text;
    expect(out).toBe('- Keep me\n\nA note paragraph? no, a fact.\n');
  });

  it('puts a forgotten line back where it was: current at the end, past at the top of Past', () => {
    const removed = factLine(FERNWAY, 'm_8f3k2q9x0a')!;
    expect(removed.section).toBe('current');
    const without = applyMemoryEdits(FERNWAY, [{ op: 'remove', id: 'm_8f3k2q9x0a' }], noAdopt).text;
    const restored = applyMemoryEdits(without, [{ op: 'insertLine', line: removed.line, section: 'current' }], noAdopt).text;
    expect(parseMemoryFile(restored).facts.map((fact) => fact.id)).toEqual(['m_7q2x9k4d1w', derivedId('Paid social pushes Trail, billed yearly.', 0), 'm_8f3k2q9x0a', 'm_9d1x7e4t2b']);
    const old = factLine(FERNWAY, 'm_9d1x7e4t2b')!;
    expect(old).toEqual({ line: '- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 until=2026-12-08 source=file:4f0e2a77@1 confirmedBy=user:u_8d2 kind=date -->', section: 'past' });
    const noPast = applyMemoryEdits(FERNWAY, [{ op: 'remove', id: 'm_9d1x7e4t2b' }], noAdopt).text;
    expect(applyMemoryEdits(noPast, [{ op: 'insertLine', line: old.line, section: 'past' }], noAdopt).text).toBe(FERNWAY);
    expect(factLine(FERNWAY, 'm_nothere00')).toBeNull();
  });

  it('forgets everything: every fact out, headings, header and notes kept', () => {
    const text = `${FERNWAY}\nSome note under Past? It is a fact.\n\n\`\`\`\n- code\n\`\`\`\n`;
    const out = applyMemoryEdits(text, [{ op: 'removeAllFacts' }], noAdopt).text;
    expect(parseMemoryFile(out).facts).toEqual([]);
    expect(out).toBe(`# What Otterflo remembers\n\n${HEADER_COMMENT}\n\n\n## Past\n\n\n\n\`\`\`\n- code\n\`\`\`\n`);
  });

  it('moves current facts whose until has come to Past, and gives Past facts without until today', () => {
    const text = '- Ends today <!-- id=m_1111111111 since=2026-01-01 until=2026-12-08 -->\n- Ends later <!-- id=m_2222222222 since=2026-01-01 until=2027-01-01 -->\n\n## Past\n\n- No until <!-- id=m_3333333333 since=2025-01-01 -->\n';
    const out = applyMemoryEdits(text, [], noAdopt).text;
    expect(out).toBe(
      '- Ends later <!-- id=m_2222222222 since=2026-01-01 until=2027-01-01 -->\n\n## Past\n\n- Ends today <!-- id=m_1111111111 since=2026-01-01 until=2026-12-08 -->\n- No until <!-- id=m_3333333333 since=2025-01-01 until=2026-12-08 -->\n',
    );
  });

  it('drops the oldest Past facts beyond the cap, never a current one', () => {
    const past = Array.from({ length: 5 }, (_, i) => `- Old ${i} <!-- id=m_000000000${i} since=2025-01-01 until=2025-0${i + 1}-01 -->`);
    const text = `- Current <!-- id=m_cccccccccc since=2026-01-01 -->\n\n## Past\n\n${past.join('\n')}\n`;
    const { text: out, droppedPast } = applyMemoryEdits(text, [], { ...noAdopt, maxPast: 3 });
    expect(droppedPast).toBe(2);
    expect(parseMemoryFile(out).facts.map((fact) => fact.text)).toEqual(['Current', 'Old 2', 'Old 3', 'Old 4']);
  });

  it('refuses edits to facts that are not there or not where the edit needs them', () => {
    const attempt = (edit: Parameters<typeof applyMemoryEdits>[1][number]) => {
      try {
        applyMemoryEdits(FERNWAY, [edit], noAdopt);
        return null;
      } catch (error) {
        return error instanceof MemoryEditError ? error.code : 'other';
      }
    };
    expect(attempt({ op: 'remove', id: 'm_zzzzzzzzzz' })).toBe('not_found');
    expect(attempt({ op: 'toPast', id: 'm_9d1x7e4t2b', until: TODAY })).toBe('not_current');
    expect(attempt({ op: 'toCurrent', id: 'm_7q2x9k4d1w' })).toBe('not_past');
  });

  it('rewrites a broken comment whole when it adopts', () => {
    const text = '- Broken <!-- since=2026-03-04 custom=1\n';
    const id = derivedId('Broken', 0);
    const out = applyMemoryEdits(text, [], adoptAll({ [id]: 'm_mmmmmmmmmm' })).text;
    expect(out).toBe('- Broken <!-- id=m_mmmmmmmmmm since=2026-03-04 source=file:node@3 confirmedBy=user:u_1 custom=1 -->\n');
    expect(parseMemoryFile(out).facts[0]).toMatchObject({ id: 'm_mmmmmmmmmm', adopted: true, text: 'Broken' });
  });
});
