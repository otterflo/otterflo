import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeEventsHub } from '../../../agent-files/services/me-events.hub.js';
import type { AskWhen, MergeStatesService, PullRef } from '../../../github/services/merge-states.service.js';
import { PullEventsService } from '../pull-events.service.js';
import type { PullGithubService } from '../pull-github.service.js';
import type { PullRecordsService } from '../pull-records.service.js';

describe('github.pull.updated (contracts/pull-request-review.md, "Events and caching")', () => {
  let published: Array<{ type: string; deliveries: Array<{ userId: string; data: Record<string, unknown> }> }>;
  let dropped: string[];
  let events: PullEventsService;
  /** What the merge states heard, in the order of what was dropped; and whether one was known. */
  let known: boolean;
  let tell: Parameters<MergeStatesService['tellWith']>[0];

  beforeEach(() => {
    vi.useFakeTimers();
    published = [];
    dropped = [];
    known = false;
    const dataSource = { query: async () => [{ user_id: 'u-alex' }, { user_id: 'u-sam' }] };
    const hub = { publish: async (type: string, deliveries: never) => void published.push({ type, deliveries }) } as unknown as MeEventsHub;
    const github = { changed: async (repo: string, number: number) => void dropped.push(`${repo}#${number}`) } as unknown as PullGithubService;
    const mergeStates = {
      tellWith: (told: typeof tell) => void (tell = told),
      changed: async ({ number }: PullRef, ask: AskWhen) => {
        dropped.push(`forgot #${number}, asked ${ask}`);
        return known;
      },
    } as unknown as MergeStatesService;
    events = new PullEventsService(dataSource as never, hub, github, {} as PullRecordsService, mergeStates);
  });
  afterEach(() => {
    events.onModuleDestroy();
    vi.useRealTimers();
  });

  const change = (parts: Parameters<PullEventsService['changed']>[0]['parts'], ask?: AskWhen) => events.changed({ workspaceId: 'w1', mountId: 'm1', repo: 'acme/api', number: 318, parts, ask });

  it('sends at once, then at most once every 2 seconds with the parts merged, to whoever reads the folder', async () => {
    await change(['threads']);
    expect(published).toHaveLength(1);
    expect(published[0]).toEqual({
      type: 'github.pull.updated',
      deliveries: [
        { userId: 'u-alex', data: { workspaceId: 'w1', mountId: 'm1', number: 318, parts: ['threads'] } },
        { userId: 'u-sam', data: { workspaceId: 'w1', mountId: 'm1', number: 318, parts: ['threads'] } },
      ],
    });
    await change(['timeline']);
    await change(['merge', 'threads']);
    expect(published).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(published).toHaveLength(2);
    expect(published[1]!.deliveries[0]!.data.parts).toEqual(['threads', 'timeline', 'merge']);
    // What every instance keeps is dropped on each change, at once.
    expect(dropped.filter((each) => !each.startsWith('forgot'))).toEqual(['acme/api#318', 'acme/api#318', 'acme/api#318']);
  });

  it("forgets whether it merges before anyone reads it again, for what may change that", async () => {
    await change(['timeline']);
    await change(['header']);
    expect(dropped).toEqual(['acme/api#318', 'acme/api#318']);
    dropped = [];
    await change(['checks', 'merge']);
    await change(['header', 'files', 'timeline', 'merge']);
    await change(['merge'], 'never');
    expect(dropped).toEqual(['forgot #318, asked soon', 'acme/api#318', 'forgot #318, asked later', 'acme/api#318', 'forgot #318, asked never', 'acme/api#318']);
  });

  it('says so when a conversation on its lines had it known no more', async () => {
    known = true;
    await change(['threads']);
    expect(published[0]!.deliveries[0]!.data.parts).toEqual(['threads', 'merge']);
  });

  it("tells of GitHub's answer without forgetting it", async () => {
    events.onModuleInit();
    await tell({ workspaceId: 'w1', mountId: 'm1', repo: 'acme/api', number: 318 });
    expect(published.map(({ deliveries }) => deliveries[0]!.data.parts)).toEqual([['merge']]);
    expect(dropped).toEqual(['acme/api#318']);
  });
});
