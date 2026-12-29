import { describe, expect, it, vi } from 'vitest';
import { filesNow } from '../files-now.js';

const WORKSPACE = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('filesNow', () => {
  it('asks once for all of them, each once, and says where each one is', async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => [{ node_id: id(1), root_id: id(9), path: '/General/plan.md' }]);
    const found = await filesNow(query, WORKSPACE, [id(1), id(2), id(1)]);
    expect(found).toEqual(new Map([[id(1), { path: '/General/plan.md', rootId: id(9) }]]));
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![1]).toEqual([[id(1), id(2)], WORKSPACE]);
    expect(query.mock.calls[0]![0]).not.toContain('"root_id" = ANY');
  });

  it('looks only in the folders given', async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => []);
    await filesNow(query, WORKSPACE, [id(1)], [id(9)]);
    expect(query.mock.calls[0]![0]).toContain('"root_id" = ANY($3::uuid[])');
    expect(query.mock.calls[0]![1]).toEqual([[id(1)], WORKSPACE, [id(9)]]);
  });

  it('asks nothing for no files, for ids that are none, and in no folder', async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => []);
    expect(await filesNow(query, WORKSPACE, [])).toEqual(new Map());
    expect(await filesNow(query, WORKSPACE, ['plan.md'])).toEqual(new Map());
    expect(await filesNow(query, WORKSPACE, [id(1)], [])).toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
  });
});
