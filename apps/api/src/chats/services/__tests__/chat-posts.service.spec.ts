import { describe, expect, it, vi } from 'vitest';
import type { Run } from '../../../runs/entities/run.entity.js';
import { MAX_POSTS, POST_CAP_MESSAGE } from '../../../runs/lib/posts.js';
import { StorageError } from '../../../storage/lib/storage-http.js';
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import { ChatPostsService, type PostReach } from '../chat-posts.service.js';

const RUN = '11111111-1111-4111-8111-111111111111';
const run = (fields: Partial<Run> = {}) =>
  ({ id: RUN, kind: 'chat', chatId: 'c1', taskId: null, posts: true, status: 'running', ...fields }) as Run;

const node = (path: string, id = `n-${path}`): StorageNode =>
  ({ id, rootId: path.startsWith('/Finance') ? 'r-finance' : 'r-general', path, kind: 'file', name: path, parentId: null, updatedAt: '', updatedBy: { name: '' } }) as unknown as StorageNode;

/** The service with a database that counts posts as Postgres would, and a stream that records events. */
function service(options: { count?: number; ended?: boolean; failAppend?: boolean } = {}) {
  let count = options.count ?? 0;
  const ended = options.ended ?? false;
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('"post_count" + 1')) {
      if (ended || count >= MAX_POSTS) return [[], 0];
      count++;
      return [[{ post_count: count }], 1];
    }
    if (sql.includes('"post_count" - 1')) {
      count = Math.max(count - 1, 0);
      return [[], 1];
    }
    if (sql.startsWith('SELECT "post_count"')) return [{ post_count: count, status: ended ? 'finished' : 'running', finished_at: ended ? new Date() : null }];
    throw new Error(`Unexpected query: ${sql}`);
  });
  const events: Array<{ runId: string; type: string; data: Record<string, unknown> }> = [];
  const streams = {
    appendEvent: vi.fn(async (runId: string, type: string, data: Record<string, unknown>) => {
      if (options.failAppend) throw new Error('Redis is down');
      events.push({ runId, type, data });
    }),
  };
  const posts = new ChatPostsService({ query } as never, streams as never);
  return { posts, events, count: () => count };
}

const reach = (overrides: Partial<PostReach> = {}): PostReach => ({
  resolve: async (path) => (path.startsWith('/Finance') ? null : node(path)),
  comment: vi.fn(async () => undefined),
  ...overrides,
});

describe('posting (post_message)', () => {
  it("adds a chat run's post to its events, with its attachments' folders, and counts it", async () => {
    const { posts, events, count } = service();
    const result = await posts.for(run(), reach()).post({ text: '  Three accounts are at risk.  ', attachments: ['/General/plan.md', 'General/plan.md'] });
    expect(result).toEqual({ posted: true, count: 1, left: MAX_POSTS - 1 });
    expect(events).toEqual([
      {
        runId: RUN,
        type: 'post.created',
        data: { text: 'Three accounts are at risk.', attachments: [{ nodeId: 'n-/General/plan.md', rootId: 'r-general' }], source: 'post' },
      },
    ]);
    expect(count()).toBe(1);
  });

  it("posts nothing when an attachment isn't one the person can open, and it doesn't count", async () => {
    const { posts, events, count } = service();
    await expect(posts.for(run(), reach()).post({ text: 'See.', attachments: ['/Finance/q4.md'] })).rejects.toThrow(
      "You can attach only files and folders the person you work for can open, and /Finance/q4.md isn't one. Nothing was posted.",
    );
    const forbidden = reach({ resolve: async () => Promise.reject(new StorageError(403, 'forbidden', 'Forbidden')) });
    await expect(posts.for(run(), forbidden).post({ text: 'See.', attachments: ['/General/x.md'] })).rejects.toThrow("isn't one");
    await expect(posts.for(run(), reach()).post({ text: 'See.', attachments: ['/'] })).rejects.toThrow('not "/"');
    await expect(posts.for(run(), reach()).post({ text: 'See.', attachments: ['/General/../Finance'] })).rejects.toThrow('Paths cannot contain');
    expect(events).toEqual([]);
    expect(count()).toBe(0);
  });

  it('stops at the cap with words the agent can act on', async () => {
    const { posts, events } = service({ count: MAX_POSTS - 1 });
    expect(await posts.for(run(), reach()).post({ text: 'Last one.' })).toEqual({ posted: true, count: MAX_POSTS, left: 0 });
    await expect(posts.for(run(), reach()).post({ text: 'One more.' })).rejects.toThrow(POST_CAP_MESSAGE);
    expect(events).toHaveLength(1);
  });

  it('refuses a run that ended, and one without posts', async () => {
    await expect(service({ ended: true }).posts.for(run(), reach()).post({ text: 'Late.' })).rejects.toThrow("This run has ended, so it can't post any more.");
    await expect(service().posts.for(run({ posts: false }), reach()).post({ text: 'Hi.' })).rejects.toThrow("This run doesn't post");
    await expect(service().posts.for(run(), reach()).post({ text: '   ' })).rejects.toThrow('A post needs some text.');
  });

  it("gives the count back when the post couldn't go out", async () => {
    const { posts, count } = service({ failAppend: true });
    await expect(posts.for(run(), reach()).post({ text: 'Hi.' })).rejects.toThrow('Redis is down');
    expect(count()).toBe(0);
  });

  it("makes a task run's post a comment on its own task, naming the attachments", async () => {
    const { posts, events } = service();
    const comment = vi.fn(async () => undefined);
    const task = run({ kind: 'task', chatId: null, taskId: 'MKT-12' });
    await posts.for(task, reach({ comment })).post({ text: 'Drafted the emails.', attachments: ['/General/emails.md'] });
    expect(comment).toHaveBeenCalledWith('MKT-12', 'Drafted the emails.\n\nAttached: /General/emails.md');
    await posts.for(task, reach({ comment })).post({ text: 'Done.' });
    expect(comment).toHaveBeenLastCalledWith('MKT-12', 'Done.');
    expect(events).toEqual([]);
  });
});
