import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { itemKey } from '../../../runs/lib/action-notices.js';
import { ActionItemsService } from '../action-items.service.js';

const READER = { workspaceId: 'ws-1', userId: 'dana' };
const item = (id: string) => ({ kind: 'routine' as const, id });

describe("what a run's lines are about, by the kind's own rule (contracts/chat-sharing.md, \"Hidden parts\")", () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks the kind once for them all, and answers with the names it gives', async () => {
    const items = new ActionItemsService();
    const names = vi.fn(async (ids: readonly string[]) => new Map(ids.filter((id) => id !== 'r-3').map((id) => [id, `Routine ${id}`])));
    items.set('routine', names);
    const found = await items.names([item('r-1'), item('r-2'), item('r-1'), item('r-3')], READER);
    expect(names).toHaveBeenCalledTimes(1);
    expect(names).toHaveBeenCalledWith(['r-1', 'r-2', 'r-3'], READER);
    expect([...found]).toEqual([
      ['routine:r-1', 'Routine r-1'],
      ['routine:r-2', 'Routine r-2'],
    ]);
    expect(found.has(itemKey(item('r-3')))).toBe(false);
    expect(await items.names([], READER)).toEqual(new Map());
    expect(names).toHaveBeenCalledTimes(1);
  });

  it('names nothing of a kind nobody registered, or whose rule fails', async () => {
    const items = new ActionItemsService();
    expect(await items.names([item('r-1')], READER)).toEqual(new Map());
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    items.set('routine', () => Promise.reject(new Error('the database is away')));
    expect(await items.names([item('r-1')], READER)).toEqual(new Map());
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('the database is away'));
  });
});
