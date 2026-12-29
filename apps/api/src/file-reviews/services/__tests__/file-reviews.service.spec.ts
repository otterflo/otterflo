import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { FileReviewsService } from '../file-reviews.service.js';

/* Keep and Rewind on a file only its person can open: one in their own Private, or shared with them alone. */

const NODE = '3f0d3f36-6a5c-4d0a-9a55-0c5b2f3f9a01';
const alex = { userId: 'u1', name: 'Alex Morgan' } as unknown as Actor;
const script = { ...alex, apiKey: { id: 'k', name: 'Script' } } as unknown as Actor;

function setUp() {
  const saved: unknown[][] = [];
  // The storage service finds a private file only with a token that names its root.
  const issue = vi.fn(async (_actor: Actor, _workspace: string, _agent?: unknown, options: { myFiles?: string } = {}) => ({ token: options.myFiles ? 'with-private' : 'without' }));
  const file = { id: NODE, kind: 'file', name: 'plan.md', path: '/Private/plans/plan.md', version: 2 };
  const storage = { withToken: (token: string) => ({ node: async () => (token === 'with-private' ? file : null) }) };
  const service = new FileReviewsService(
    { query: async (_sql: string, params: unknown[]) => void saved.push(params) } as never,
    { findOneByOrFail: async () => ({ nodeId: NODE, version: 2, decision: 'kept', decidedAt: new Date(0) }) } as never,
    { membership: async () => ({ role: 'member' }) } as never,
    { issue } as never,
    storage as never,
    { record: async () => undefined } as never,
  );
  const keep = (actor: Actor) => service.record(actor, 'w', NODE, { version: 2, decision: 'kept' });
  return { keep, saved };
}

describe('keeping an agent’s change to a private file', () => {
  it('is remembered for the person themselves', async () => {
    const { keep, saved } = setUp();
    await expect(keep(alex)).resolves.toMatchObject({ nodeId: NODE, version: 2, decision: 'kept' });
    expect(saved).toEqual([['w', 'u1', NODE, 2, 'kept', null, null]]);
  });

  it('never reaches it with an API key', async () => {
    const { keep, saved } = setUp();
    await expect(keep(script)).rejects.toMatchObject({ status: 404, message: 'File not found.' });
    expect(saved).toEqual([]);
  });
});
