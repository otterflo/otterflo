import { describe, expect, it } from 'vitest';
import { ANSWER_MAX_BYTES, ANSWER_MAX_ROWS, answerKey, describeAnswer, queryAnswer } from '../source-answers.js';

const SOURCE = { id: '11111111-0000-4000-8000-000000000001', name: 'Larkspur' };
const AUDIENCE = { id: '22222222-0000-4000-8000-000000000002', name: 'Finance' };

/** What the runner sends in `input`: each string cut to 4,096 characters, with "…" (apps/runner/src/acp.rs). */
const asRunnerSends = (text: string) => {
  const characters = Array.from(text);
  return characters.length > 4096 ? `${characters.slice(0, 4095).join('')}…` : text;
};

describe('answer keys', () => {
  it("give a step and its call the same key, from the call's own words", () => {
    const sql = 'SELECT id, email FROM contacts';
    expect(answerKey('query_source', { source: 'Larkspur', sql })).toMatch(/^[0-9a-f]{32}$/);
    expect(answerKey('query_source', { source: 'Larkspur', sql })).toBe(answerKey('query_source', { source: 'Larkspur', sql, locations: [] }));
    // Another query, another source, another tool: another key.
    expect(answerKey('query_source', { source: 'Larkspur', sql: 'SELECT id FROM contacts' })).not.toBe(answerKey('query_source', { source: 'Larkspur', sql }));
    expect(answerKey('query_source', { source: 'larkspur', sql })).not.toBe(answerKey('query_source', { source: 'Larkspur', sql }));
    expect(answerKey('describe_source', { source: 'Larkspur' })).not.toBe(answerKey('describe_source', { source: 'Larkspur', table: 'contacts' }));
  });

  it('match a long query the runner cut, and NUL cleaned on the way', () => {
    const sql = `SELECT id FROM contacts WHERE id IN (${Array.from({ length: 2000 }, (_, i) => i).join(', ')})`;
    expect(sql.length).toBeGreaterThan(4096);
    expect(answerKey('query_source', { source: 'Larkspur', sql: asRunnerSends(sql) })).toBe(answerKey('query_source', { source: 'Larkspur', sql }));
    expect(answerKey('query_source', { source: 'Larkspur', sql: 'SELECT 1' })).toBe(answerKey('query_source', { source: 'Lark\u0000spur', sql: 'SELECT 1' }));
  });

  it("are null when the input can't tell, so the step gets no answer", () => {
    expect(answerKey('query_source', undefined)).toBeNull();
    expect(answerKey('query_source', { sql: 'SELECT 1' })).toBeNull();
    expect(answerKey('query_source', { source: 'Larkspur' })).toBeNull();
    expect(answerKey('query_source', { source: 'Larkspur', sql: 'SELECT 1', inputTruncated: true })).toBeNull();
    expect(answerKey('describe_source', { source: 'Larkspur', table: ['contacts'] })).toBeNull();
    expect(answerKey('read_file', { source: 'Larkspur', sql: 'SELECT 1' })).toBeNull();
  });
});

describe('query answers', () => {
  const result = (rows: unknown[][]) => ({
    columns: [
      { name: 'id', type: 'int8', masked: false },
      { name: 'email', type: 'text', masked: true },
    ],
    rows,
    rowCount: rows.length,
    truncated: false,
    audience: AUDIENCE,
    elapsedMs: 38,
  });

  it('keep what the query returned, as it came back', () => {
    const answer = queryAnswer(SOURCE, 'SELECT id, email FROM contacts', result([[1, 'a•••@quillfeather.example']]));
    expect(answer).toEqual({
      tool: 'query_source',
      source: SOURCE,
      sql: 'SELECT id, email FROM contacts',
      columns: result([]).columns,
      rows: [[1, 'a•••@quillfeather.example']],
      rowCount: 1,
      shown: 1,
      truncated: false,
      audience: AUDIENCE,
      elapsedMs: 38,
    });
  });

  it(`keep the first ${ANSWER_MAX_ROWS} rows, and say how many came back`, () => {
    const answer = queryAnswer(SOURCE, 'SELECT id, email FROM contacts', result(Array.from({ length: 250 }, (_, i) => [i, `${i}•••@example.com`])));
    expect(answer.rows).toHaveLength(ANSWER_MAX_ROWS);
    expect(answer).toMatchObject({ rowCount: 250, shown: ANSWER_MAX_ROWS });
    expect(answer.rows.at(-1)).toEqual([ANSWER_MAX_ROWS - 1, `${ANSWER_MAX_ROWS - 1}•••@example.com`]);
  });

  it('stop at 256 KB, and cut a long value', () => {
    const wide = 'x'.repeat(3000);
    const answer = queryAnswer(SOURCE, 'SELECT id, note FROM notes', result(Array.from({ length: 150 }, (_, i) => [i, wide])));
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(ANSWER_MAX_BYTES);
    expect(answer.shown).toBeLessThan(150);
    expect(answer.shown).toBeGreaterThan(50);
    expect(answer.rowCount).toBe(150);
    const long = queryAnswer(SOURCE, 'SELECT note FROM notes', result([['y'.repeat(10_000)], [{ deep: 'z'.repeat(10_000) }]]));
    expect(Array.from(long.rows[0]![0] as string)).toHaveLength(4096);
    expect(long.rows[0]![0]).toMatch(/…$/);
    expect(typeof long.rows[1]![0]).toBe('string');
  });
});

describe('describe answers', () => {
  const tables = [
    { schema: 'public', name: 'contacts', rows: 120, columns: [{ name: 'id', type: 'int8', access: 'visible' }, { name: 'email', type: 'text', access: 'masked' }] },
    { schema: 'billing', name: 'invoices', rows: 180, columns: [{ name: 'amount', type: 'numeric', access: 'visible' }] },
  ];

  it('keep the columns the call returned, masked marked, with types only when it named a table', () => {
    expect(describeAnswer(SOURCE, AUDIENCE, null, tables, 'public')).toEqual({
      tool: 'describe_source',
      source: SOURCE,
      audience: AUDIENCE,
      table: null,
      tables: [
        { name: 'contacts', rows: 120, columns: [{ name: 'id', masked: false }, { name: 'email', masked: true }] },
        { name: 'billing.invoices', rows: 180, columns: [{ name: 'amount', masked: false }] },
      ],
      tableCount: 2,
    });
    expect(describeAnswer(SOURCE, AUDIENCE, 'contacts', [tables[0]!], 'public').tables).toEqual([
      { name: 'contacts', rows: 120, columns: [{ name: 'id', masked: false, type: 'int8' }, { name: 'email', masked: true, type: 'text' }] },
    ]);
  });
});
