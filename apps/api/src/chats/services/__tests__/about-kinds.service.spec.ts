import { describe, expect, it, vi } from 'vitest';
import { forbidden, notFound, storageUnavailable } from '../../../common/lib/errors.js';
import { storedAbout } from '../../lib/message-about.js';
import { type AboutItem, AboutKindsService, type AboutPerson, type AboutReader } from '../about-kinds.service.js';

const reader = { workspaceId: 'w', userId: 'u' } as AboutReader;
const item = (kind: 'node' | 'chat' | 'routine', id: string): AboutItem => ({ about: storedAbout(kind, { id, name: id }, []), own: false });

describe('AboutKindsService', () => {
  it('asks each kind once for all of its things, and answers in order', async () => {
    const kinds = new AboutKindsService();
    const nodes = vi.fn(async (items: readonly AboutItem[]) => items.map(({ about }) => about.id === 'n2'));
    const chats = vi.fn(async (items: readonly AboutItem[]) => items.map(() => true));
    kinds.set('node', { resolve: async () => null, visible: nodes });
    kinds.set('chat', { resolve: async () => null, visible: chats });
    expect(await kinds.visible([item('node', 'n1'), item('chat', 'c1'), item('node', 'n2'), item('chat', 'c2')], reader)).toEqual([false, true, true, true]);
    expect(nodes).toHaveBeenCalledTimes(1);
    expect(chats).toHaveBeenCalledTimes(1);
  });

  it('hides a kind nobody registered, one whose lookup fails, and one that says less than it was asked', async () => {
    const kinds = new AboutKindsService();
    kinds.set('node', { resolve: async () => null, visible: async () => Promise.reject(new Error('down')) });
    kinds.set('chat', { resolve: async () => null, visible: async () => [true] });
    expect(await kinds.visible([item('routine', 'r1'), item('node', 'n1'), item('chat', 'c1'), item('chat', 'c2')], reader)).toEqual([false, false, true, false]);
    expect(await kinds.resolve('routine', 'r1', {} as AboutPerson)).toBeNull();
    expect(kinds.has('routine')).toBe(false);
  });

  it("takes a module's own 403 and 404 for no such thing, and passes any other failure on", async () => {
    const kinds = new AboutKindsService();
    const failing = (error: Error) => ({ resolve: async () => Promise.reject(error), visible: async () => [] });
    kinds.set('node', failing(notFound('File not found.')));
    kinds.set('chat', failing(forbidden("You can't open the Finance folder.")));
    kinds.set('routine', failing(storageUnavailable()));
    expect(await kinds.resolve('node', 'n1', {} as AboutPerson)).toBeNull();
    expect(await kinds.resolve('chat', 'c1', {} as AboutPerson)).toBeNull();
    await expect(kinds.resolve('routine', 'r1', {} as AboutPerson)).rejects.toMatchObject({ code: 'storage_unavailable' });
  });

  it('gives the words a kind has for now, else the kept ones, and none for what is gone or could not be read', async () => {
    const kinds = new AboutKindsService();
    const rules = { resolve: async () => null, visible: async () => [] };
    kinds.set('node', rules);
    kinds.set('routine', { ...rules, tell: async () => Promise.reject(new Error('down')) });
    kinds.set('chat', { ...rules, tell: async (items) => items.map(({ id }) => (id === 'c1' ? { thing: `now ${id}`, roots: ['r1'] } : null)) });
    const about = (kind: 'node' | 'routine' | 'chat' | 'account', id: string, more: { said?: string; file?: { nodeId: string } } = {}) => storedAbout(kind, { id, name: id, ...more }, []);
    const told = await kinds.tell(
      [
        about('node', 'n1', { file: { nodeId: 'n1' } }),
        about('chat', 'c1', { said: 'the chat "c1"' }),
        about('node', 'n2', { said: 'the task MKT-1', file: { nodeId: 'n2' } }),
        about('chat', 'c2', { said: 'the chat "c2"' }),
        about('routine', 'r1', { said: 'the routine "r1"' }),
        about('account', 'a1', { said: 'the connected account "a1"' }),
        about('node', 'n3'),
      ],
      { workspaceId: 'w', userId: 'u' },
    );
    // A file has no words but its path, which its folder decides. `c2` is gone, `r1` can't be read, nobody has rules for `a1`.
    expect(told).toEqual([{ thing: '' }, { thing: 'now c1', roots: ['r1'] }, { thing: 'the task MKT-1' }, null, null, null, null]);
  });

  it('tells the kind that a message about its thing went to the agent, when the kind wants to know', async () => {
    const kinds = new AboutKindsService();
    const rules = { resolve: async () => null, visible: async () => [] };
    const sentTo = vi.fn(async () => undefined);
    kinds.set('approval', { ...rules, sentTo });
    kinds.set('chat', rules);
    const run = { id: 'r1', startedBy: 'u' };
    const card = storedAbout('approval', { id: 'a1', name: 'Send it?' }, []);
    await kinds.sentTo(card, run);
    await kinds.sentTo(storedAbout('chat', { id: 'c1', name: 'c1' }, []), run);
    await kinds.sentTo(storedAbout('routine', { id: 'r1', name: 'r1' }, []), run);
    expect(sentTo.mock.calls).toEqual([[card, run]]);
  });
});
