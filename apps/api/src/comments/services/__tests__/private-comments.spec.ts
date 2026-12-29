import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { CommentPromptInput } from '../../lib/comment-prompt.js';
import { CommentRunsService } from '../comment-runs.service.js';
import { CommentsService } from '../comments.service.js';

/* Comments on a file only its person can open: one in their own Private, or shared with them alone. */

const NODE = '3f0d3f36-6a5c-4d0a-9a55-0c5b2f3f9a01';
/** A private share root's id: a version-8 UUID. */
const PRIVATE_ROOT = '3f0d3f36-6a5c-8d0a-9a55-0c5b2f3f9a02';
const alex = { userId: 'u1', name: 'Alex Morgan' } as unknown as Actor;
const script = { ...alex, apiKey: { id: 'k', name: 'Script' } } as unknown as Actor;

describe('comments on a private file', () => {
  const file = { id: NODE, rootId: PRIVATE_ROOT, kind: 'file', name: 'plan.md', path: '/Private/plan.md' };
  // The storage service finds a private file only with a token that names its root.
  const issue = vi.fn(async (_actor: Actor, _workspace: string, _agent?: unknown, options: { myFiles?: string } = {}) => ({ token: options.myFiles === 'read' ? 'with-private' : 'without' }));
  const storage = { withToken: (token: string) => ({ node: async () => (token === 'with-private' ? file : null) }) };
  const service = new CommentsService(
    { query: async () => [{ open: 0, resolved: 0 }] } as never,
    { find: async () => [] } as never,
    { membership: async () => ({ role: 'member' }) } as never,
    { issue } as never,
    storage as never,
    {} as never,
    {} as never,
  );

  it('are read by the person themselves', async () => {
    await expect(service.list(service.forRequest(alex, 'w'), NODE)).resolves.toEqual({ threads: [], counts: { open: 0, resolved: 0 } });
  });

  it('are never read with an API key', async () => {
    await expect(service.list(service.forRequest(script, 'w'), NODE)).rejects.toMatchObject({ status: 404, message: 'File not found.' });
  });
});

describe('asking an agent in a comment on a file from a Private', () => {
  const OFFER = '3f0d3f36-6a5c-4d0a-9a55-0c5b2f3f9a03';
  const nodes: Record<string, unknown> = {
    [NODE]: { id: NODE, parentId: OFFER, rootId: PRIVATE_ROOT, kind: 'file', name: 'plan.md', path: '/Private/Offer/plan.md' },
    [OFFER]: { id: OFFER, parentId: PRIVATE_ROOT, rootId: PRIVATE_ROOT, kind: 'folder', name: 'Offer', path: '/Private/Offer' },
  };
  const ask = async (sharedNodes: string[], seen: Record<string, unknown> = nodes) => {
    const query = vi.fn(async (sql: string, [, ids]: [string, string[]]) => (sql.includes('person_shares') && ids.some((id) => sharedNodes.includes(id)) ? [{}] : []));
    const check = vi.fn(async () => {
      throw new Error('asked');
    });
    const service = new CommentsService(
      { query } as never,
      {} as never,
      { membership: async () => ({ role: 'member' }) } as never,
      { issue: async () => ({ token: 't' }) } as never,
      { withToken: () => ({ node: async (id: string) => seen[id] ?? null, resolve: async () => null }) } as never,
      {} as never,
      { check } as never,
    );
    return service.create(service.forRequest(alex, 'w'), NODE, { body: 'Shorter, please. <@agent:otterflo>' }).catch((error: Error & { status?: number }) => error);
  };

  it('is taken while only its person has the file', async () => {
    expect(await ask([])).toMatchObject({ message: 'asked' });
  });

  it('is refused once the file, or a folder it is in, is shared: the others would read what the agent finds in the asker’s own files', async () => {
    const refused = { status: 403, message: expect.stringContaining('Ask it in a chat instead') };
    expect(await ask([NODE])).toMatchObject(refused);
    expect(await ask([OFFER])).toMatchObject(refused);
    // Someone it is shared with sees the shared folder and nothing above it.
    expect(await ask([OFFER], { ...nodes, [OFFER]: { ...(nodes[OFFER] as object), parentId: '3f0d3f36-6a5c-4d0a-9a55-0c5b2f3f9a04' } })).toMatchObject(refused);
  });
});

describe('asking an agent in a comment', () => {
  const prompt: CommentPromptInput = { personName: 'Alex Morgan', path: '/Private/plan.md', design: false, anchor: null, body: '@Otterflo shorter, please', thread: [], threadId: 'c1' };
  const PRIVATE = '3f0d3f36-6a5c-8d0a-9a55-0c5b2f3f9a11';
  const TEAM = '3f0d3f36-6a5c-4d0a-9a55-0c5b2f3f9a12';
  /** Who the message asks, and what it is kept with. */
  const asked = async (actor: Actor, rootId: string) => {
    const postMessage = vi.fn(async () => ({}));
    const runs = new CommentRunsService({} as never, { create: async () => ({ id: 'chat' }), postMessage } as never);
    await expect(runs.start(actor, 'w', 'otterflo', prompt, rootId)).resolves.toBe('chat');
    const [, , message, options] = postMessage.mock.calls[0] as unknown as [Actor, string, { agent: unknown }, unknown];
    return [message.agent, options];
  };

  it('lets the run read the person’s Private when the file is there', async () => {
    expect(await asked(alex, PRIVATE)).toEqual([{ id: 'otterflo', myFiles: true }, { tellsOfRoots: [PRIVATE] }]);
  });

  it('leaves it out for a file in a team folder, and for an API key', async () => {
    expect(await asked(alex, TEAM)).toEqual([{ id: 'otterflo' }, { tellsOfRoots: [TEAM] }]);
    expect((await asked(script, PRIVATE))[0]).toEqual({ id: 'otterflo' });
  });
});
