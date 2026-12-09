import { describe, expect, it } from 'vitest';
import { type LoadFact, type LoadGroup, MEMORY_SECTION_INTRO, memoryLine, pickWithinBudget, renderMemorySection, scoreFacts } from '../load.js';
import { FACT_LOAD_CHARS, MEMORY_LOAD_CHARS } from '../memory-limits.js';

const TODAY = new Date('2026-12-08T12:00:00Z');
const fact = (id: string, extra: Partial<LoadFact> = {}): LoadFact => ({
  id,
  text: `Fact ${id}.`,
  since: '2026-12-08',
  confirmed: false,
  fileKey: 'team:fernway',
  scope: 'team',
  match: 0,
  ...extra,
});

const GROUPS: LoadGroup[] = [
  { fileKey: 'team:fernway', heading: 'Fernway', scope: 'team' },
  { fileKey: 'project:spring', heading: 'Fernway · Spring launch', scope: 'project' },
  { fileKey: 'workspace', heading: 'Acme Studio', scope: 'workspace' },
  { fileKey: 'personal', heading: 'Just for you', scope: 'personal' },
];

describe('scoreFacts', () => {
  it('weighs match 0.55, recency 0.25 and confirmation 0.20', () => {
    const scored = scoreFacts(
      [fact('m_a', { match: 0.4 }), fact('m_b', { since: '2026-10-09', match: 0.2 }), fact('m_c', { since: '2026-12-08', confirmed: true })],
      TODAY,
    );
    expect(scored.map((item) => item.id)).toEqual(['m_a', 'm_c', 'm_b']);
    const [best, confirmed, older] = scored;
    expect(best!.score).toBeCloseTo(0.55 + 0.25 * 0.5 ** (0.5 / 60), 5);
    // 60 days old: recency halves; half the best match.
    expect(older!.score).toBeCloseTo(0.55 * 0.5 + 0.25 * 0.5 ** (60.5 / 60), 5);
    expect(confirmed!.score).toBeCloseTo(0.25 * 0.5 ** (0.5 / 60) + 0.2, 5);
  });

  it('breaks ties by the narrower scope, then the newer since, then the id', () => {
    const scored = scoreFacts(
      [
        fact('m_w', { scope: 'workspace' }),
        fact('m_p2', { scope: 'personal' }),
        fact('m_t', { scope: 'team' }),
        fact('m_p', { scope: 'project' }),
        fact('m_p1', { scope: 'personal' }),
      ],
      new Date('2026-12-08T00:00:00Z'),
    );
    expect(scored.map((item) => item.id)).toEqual(['m_p', 'm_t', 'm_p1', 'm_p2', 'm_w']);
  });

  it('gives no match score when nothing matches', () => {
    const [only] = scoreFacts([fact('m_a')], new Date('2026-12-08T00:00:00Z'));
    expect(only!.score).toBeCloseTo(0.25, 5);
  });
});

describe('pickWithinBudget', () => {
  it('loads everything that fits', () => {
    const facts = [fact('m_a'), fact('m_b', { scope: 'personal', fileKey: 'personal' })];
    const picked = pickWithinBudget(facts, TODAY);
    expect(picked.facts).toHaveLength(2);
    expect(picked.left).toBe(0);
    expect(picked.chars).toBe(facts.reduce((sum, item) => sum + memoryLine(item).length + 1, 0));
  });

  it("keeps at least 15% for each scope, so a busy project can't crowd out the person's own", () => {
    const long = 'x'.repeat(180);
    const project = Array.from({ length: 60 }, (_, i) => fact(`m_p${String(i).padStart(2, '0')}`, { scope: 'project', fileKey: 'project:spring', text: `${long} ${i}`, match: 1, confirmed: true }));
    const personal = Array.from({ length: 10 }, (_, i) => fact(`m_me${i}`, { scope: 'personal', fileKey: 'personal', text: `Preference ${i} ${long}`, since: '2026-01-01' }));
    const picked = pickWithinBudget([...project, ...personal], TODAY);
    expect(picked.chars).toBeLessThanOrEqual(MEMORY_LOAD_CHARS);
    const mine = picked.facts.filter((item) => item.scope === 'personal');
    const mineChars = mine.reduce((sum, item) => sum + memoryLine(item).length + 1, 0);
    expect(mine.length).toBeGreaterThan(0);
    expect(mineChars).toBeGreaterThan(MEMORY_LOAD_CHARS * 0.15 - 250);
    expect(picked.left).toBe(70 - picked.facts.length);
    expect(picked.left).toBeGreaterThan(0);
  });

  it('cuts a long line a person wrote to 500 characters', () => {
    const [only] = pickWithinBudget([fact('m_long', { text: 'y'.repeat(900) })], TODAY).facts;
    expect(only!.text.length).toBe(FACT_LOAD_CHARS);
    expect(only!.text.endsWith('…')).toBe(true);
  });
});

describe('renderMemorySection', () => {
  it("is the spec's section: groups in order, newest first, ids, and what is left", () => {
    const facts = [
      fact('m_7q2x9k4d1w', { text: 'Launch day is December 29, 2026.', since: '2026-12-08' }),
      fact('m_8f3k2q9x0a', { text: 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.', since: '2026-11-20', confirmed: true }),
      fact('m_2c7w5n1r8e', { text: 'Jordan Carter approves anything public before it goes out.', since: '2026-11-04', confirmed: true, scope: 'project', fileKey: 'project:spring' }),
      fact('m_1r4v6n8c2t', { text: 'Acme Studio invoices client work on the 1st of each month.', since: '2026-10-01', confirmed: true, scope: 'workspace', fileKey: 'workspace' }),
      fact('m_4hd8s0v3ka', { text: 'Alex wants weekly updates as three bullets, no tables.', since: '2026-12-02', scope: 'personal', fileKey: 'personal' }),
    ];
    const picked = pickWithinBudget(facts, TODAY);
    const section = renderMemorySection(GROUPS, { ...picked, left: 12 })!;
    expect(section).toBe(
      [
        '## What Otterflo remembers',
        '',
        MEMORY_SECTION_INTRO,
        '',
        '### Fernway',
        '- Launch day is December 29, 2026. (since 2026-12-08) [m_7q2x9k4d1w]',
        '- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. (since 2026-11-20, confirmed) [m_8f3k2q9x0a]',
        '',
        '### Fernway · Spring launch',
        '- Jordan Carter approves anything public before it goes out. (since 2026-11-04, confirmed) [m_2c7w5n1r8e]',
        '',
        '### Acme Studio',
        '- Acme Studio invoices client work on the 1st of each month. (since 2026-10-01, confirmed) [m_1r4v6n8c2t]',
        '',
        '### Just for you',
        '- Alex wants weekly updates as three bullets, no tables. (since 2026-12-02) [m_4hd8s0v3ka]',
        '',
        '12 more in these places: recall finds them.',
        '',
      ].join('\n'),
    );
    expect(MEMORY_SECTION_INTRO).toContain('The instructions above win when they disagree.');
  });

  it('leaves out empty groups and is null when nothing loads', () => {
    const picked = pickWithinBudget([fact('m_a', { scope: 'personal', fileKey: 'personal' })], TODAY);
    const section = renderMemorySection(GROUPS, picked)!;
    expect(section).not.toContain('### Fernway');
    expect(section).toContain('### Just for you');
    expect(section).not.toContain('more in these places');
    expect(renderMemorySection(GROUPS, { facts: [], left: 3, chars: 0 })).toBeNull();
    expect(renderMemorySection([], picked)).toBeNull();
  });
});
