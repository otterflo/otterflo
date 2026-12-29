import { describe, expect, it, vi } from 'vitest';
import { indexHas } from '../index-progress.js';

const WORKSPACE = '22222222-2222-4222-8222-222222222222';
const state = (row?: { seq: string | null; done: unknown }) => vi.fn(async (_sql: string, _params: unknown[]) => (row ? [row] : []));

describe('indexHas', () => {
  it('says whether the index is as far as a change, and no for a workspace it never saw', async () => {
    expect(await indexHas(state({ seq: '12', done: [] }), WORKSPACE, 12)).toBe(true);
    expect(await indexHas(state({ seq: '12', done: [[14, 15]] }), WORKSPACE, 13)).toBe(false);
    expect(await indexHas(state({ seq: null, done: [[1, 13]] }), WORKSPACE, 13)).toBe(true);
    expect(await indexHas(state({ seq: null, done: 'x' }), WORKSPACE, 13)).toBe(false);
    expect(await indexHas(state(), WORKSPACE, 13)).toBe(false);
  });
});
