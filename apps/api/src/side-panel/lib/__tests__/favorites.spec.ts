import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { rankBetween } from '../../../tasks/lib/rank.js';
import { parseFavoriteRef, rankAtEnd, rankForMove } from '../favorites.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

/** Three favorites in order, as the list holds them. */
const list = () => {
  const first = rankAtEnd(null);
  const second = rankAtEnd(first);
  const third = rankAtEnd(second);
  return [
    { kind: 'node' as const, id: A, rank: first },
    { kind: 'chat' as const, id: B, rank: second },
    { kind: 'routine' as const, id: C, rank: third },
  ];
};

/** The list's ids in order after giving `id` a new rank. */
const orderAfter = (items: ReturnType<typeof list>, id: string, rank: string) =>
  items
    .map((item) => (item.id === id ? { ...item, rank } : item))
    .sort((x, y) => (x.rank < y.rank ? -1 : x.rank > y.rank ? 1 : 0))
    .map((item) => item.id);

describe('parseFavoriteRef', () => {
  it('takes the three kinds and a UUID, lowercased', () => {
    expect(parseFavoriteRef('node', A.toUpperCase())).toEqual({ kind: 'node', id: A });
    expect(parseFavoriteRef('chat', B)).toEqual({ kind: 'chat', id: B });
    expect(parseFavoriteRef('routine', C)).toEqual({ kind: 'routine', id: C });
  });

  it('refuses another kind or an id that is not a UUID', () => {
    for (const [kind, id] of [
      ['file', A],
      [undefined, A],
      ['node', 'MKT-12'],
      ['node', 3],
    ] as const) {
      try {
        parseFavoriteRef(kind, id, 'before');
        throw new Error('expected a refusal');
      } catch (error) {
        expect((error as AppError).code).toBe('invalid');
        expect((error as AppError).message).toMatch(/^before\./);
      }
    }
  });
});

describe('rankForMove', () => {
  it('moves a favorite before another, changing only its rank', () => {
    const items = list();
    const rank = rankForMove(items, { kind: 'routine', id: C }, { kind: 'node', id: A })!;
    expect(orderAfter(items, C, rank)).toEqual([C, A, B]);
    const middle = rankForMove(items, { kind: 'node', id: A }, { kind: 'routine', id: C })!;
    expect(orderAfter(items, A, middle)).toEqual([B, A, C]);
  });

  it('moves to the end with no before', () => {
    const items = list();
    const rank = rankForMove(items, { kind: 'node', id: A }, null)!;
    expect(orderAfter(items, A, rank)).toEqual([B, C, A]);
  });

  it('changes nothing when it is already there', () => {
    const items = list();
    expect(rankForMove(items, { kind: 'routine', id: C }, null)).toBeNull();
    expect(rankForMove(items, { kind: 'node', id: A }, { kind: 'chat', id: B })).toBeNull();
    expect(rankForMove(items, { kind: 'node', id: A }, { kind: 'node', id: A })).toBeNull();
  });

  it('fits between ranks made by many moves', () => {
    let items = list();
    for (let i = 0; i < 30; i++) {
      const rank = rankForMove(items, { kind: 'routine', id: C }, { kind: 'chat', id: B })!;
      items = items.map((item) => (item.id === C ? { ...item, rank } : item)).sort((x, y) => (x.rank < y.rank ? -1 : 1));
      expect(items.map((item) => item.id)).toEqual([A, C, B]);
      const back = rankForMove(items, { kind: 'routine', id: C }, null)!;
      items = items.map((item) => (item.id === C ? { ...item, rank: back } : item)).sort((x, y) => (x.rank < y.rank ? -1 : 1));
    }
    expect(rankBetween(items[0]!.rank, items[1]!.rank)).toBeTruthy();
  });
});
