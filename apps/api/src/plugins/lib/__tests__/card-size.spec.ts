import { describe, expect, it } from 'vitest';
import { keptCard, withFiles, withStandIns } from '../card-size.js';

const file = (bytes: number, letter = 'a') => Buffer.alloc(bytes, letter).toString('base64');
const email = (contentBase64: unknown, more: Record<string, unknown> = {}) => ({
  to: ['riley@globex.example'],
  subject: 'The plans',
  text: 'Attached.',
  attachments: [{ filename: 'plans.pdf', mimeType: 'application/pdf', contentBase64 }],
  ...more,
});
const card = (...inputs: unknown[]) => ({ account: { id: 'a1' }, items: inputs.length, inputs, preview: { kind: 'email' } });

describe('how much of a write’s calls its card holds', () => {
  it('holds a small card as it is, files and all', () => {
    const small = card(email(file(48_000)));
    expect(keptCard(small)).toBe(small);
  });

  it('holds a big one without its files’ bytes, each file by its size, wherever it is', () => {
    const big = card(email(file(150_000)), email(file(3_000)), { image: `data:image/png;base64,${file(90_000)}`, wrapped: file(6_000).replace(/(.{76})/g, '$1\r\n'), note: 'Hi' });
    expect(keptCard(big)).toEqual({
      ...card(email({ leftOut: 150_000 }), email({ leftOut: 3_000 }), { image: { leftOut: 90_000 }, wrapped: { leftOut: 6_000 }, note: 'Hi' }),
      tooBig: true,
    });
    // The agent's call keeps them.
    expect(big.inputs[0]).toEqual(email(file(150_000)));
  });

  it('keeps every word of a long text, and takes none for a file', () => {
    const story = 'A long story, floor by floor. '.repeat(6_000);
    const names = 'Riley\nCasey\n'.repeat(12_000);
    const long = card({ text: story, list: names, code: 'A1b2'.repeat(200) });
    expect(JSON.stringify(long).length).toBeGreaterThan(128 * 1024);
    expect(keptCard(long)).toBe(long);
  });

  it('holds nothing of what is more than a card can show', () => {
    expect(keptCard(card({ text: 'A long story. '.repeat(30_000) }))).toBeNull();
    // Kept again as it came in, by whoever stores it.
    const once = keptCard(card(email(file(600_000), { text: 'A long story. '.repeat(15_000) })))!;
    expect(once.tooBig).toBe(true);
    expect(keptCard(once)).toEqual(once);
  });

  it('puts the files back into an edit, and changes nothing else of it', () => {
    const call = email(file(150_000));
    const shown = email({ leftOut: 150_000 }, { subject: 'The final plans', to: ['sam@acme.example'] });
    expect(withFiles(shown, call)).toEqual({ ...call, subject: 'The final plans', to: ['sam@acme.example'] });
    // Taken out altogether, or on a card that has them: as the person sent it.
    expect(withFiles({ ...call, attachments: [] }, call)).toEqual({ ...call, attachments: [] });
    expect(withFiles(call, email(file(150_000, 'b')))).toBe(call);
    // A file in a field of its own keeps the name the person gave it.
    expect(withFiles({ file: { name: 'final.pdf', data: { leftOut: 9_000 } } }, { file: { name: 'draft.pdf', data: file(9_000) } })).toEqual({ file: { name: 'final.pdf', data: file(9_000) } });
  });

  it('refuses an edit whose file isn’t the one its card has there', () => {
    const call = { ...email(file(150_000)), attachments: [...email(file(150_000)).attachments, { filename: 'terms.pdf', mimeType: 'application/pdf', contentBase64: file(150_000, 'b') }] };
    const [plans, terms] = [
      { filename: 'plans.pdf', mimeType: 'application/pdf', contentBase64: { leftOut: 150_000 } },
      { filename: 'terms.pdf', mimeType: 'application/pdf', contentBase64: { leftOut: 150_000 } },
    ];
    expect(withFiles({ ...call, attachments: [plans, terms] }, call)).toEqual(call);
    expect(withFiles({ ...call, attachments: [plans] }, call)).toMatchObject({ attachments: [{ filename: 'plans.pdf', contentBase64: file(150_000) }] });
    // The second alone would go out with the first one's bytes.
    for (const attachments of [[terms], [terms, plans], [{ ...plans, filename: 'other.pdf' }], [{ ...plans, contentBase64: { leftOut: 5 } }], [plans, terms, plans]]) {
      expect(() => withFiles({ ...call, attachments }, call)).toThrow('can’t be changed here');
    }
    expect(() => withFiles({ ...call, text: { leftOut: 150_000 } }, call)).toThrow('can’t be changed here');
    expect(() => withFiles({ note: { leftOut: 5 } }, {})).toThrow('can’t be changed here');
  });

  it('gives a check something to read where a file was left out', () => {
    expect(withStandIns(email({ leftOut: 150_000 }))).toEqual(email('AAAA'));
  });
});
