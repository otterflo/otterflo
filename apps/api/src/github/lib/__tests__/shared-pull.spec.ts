import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GithubLink, GithubMerges, PullState } from '../github-provider.js';
import { pullSince } from '../shared-pull.js';

const LINK: GithubLink = { installationId: '77', workspaceId: 'w1' };

describe('one read of a pull request for everyone who heard the same news', () => {
  let asked: Array<{ repo: string; number: number; options: unknown }>;
  let answer: () => Promise<PullState>;
  let merges: GithubMerges;

  beforeEach(() => {
    vi.useFakeTimers();
    asked = [];
    answer = async () => ({ mergeableState: `answer ${asked.length}` }) as PullState;
    merges = { pull: (_link: GithubLink, repo: string, number: number, options: unknown) => (asked.push({ repo, number, options }), answer()) } as unknown as GithubMerges;
  });
  afterEach(() => vi.useRealTimers());

  const read = (since: number, of: { repo?: string; number?: number; link?: GithubLink } = {}) => pullSince(merges, of.link ?? LINK, of.repo ?? 'acme/api', of.number ?? 7, since).then((pull) => pull.mergeableState);

  it('is theirs while it is under way and a moment after, for news from before it began', async () => {
    const news = Date.now();
    vi.advanceTimersByTime(5_000);
    expect(await Promise.all([read(news), read(news + 20), read(news, { repo: 'Acme/API' })])).toEqual(['answer 1', 'answer 1', 'answer 1']);
    vi.advanceTimersByTime(9_000);
    expect(await read(news + 20)).toBe('answer 1');
    vi.advanceTimersByTime(2_000);
    expect(await read(news + 20)).toBe('answer 2');
  });

  it('is never an answer from before the news', async () => {
    const news = Date.now();
    vi.advanceTimersByTime(5_000);
    await read(news);
    // Heard as GitHub was asked: its answer may be from just before.
    expect(await read(Date.now())).toBe('answer 2');
    vi.advanceTimersByTime(10);
    expect(await read(Date.now())).toBe('answer 3');
  });

  it("is of one pull request, and a refusal is only its own reader's", async () => {
    const news = Date.now() - 1;
    expect(await Promise.all([read(news), read(news, { number: 8 }), read(news, { repo: 'acme/web' }), read(news, { link: { ...LINK, installationId: '78' } })])).toHaveLength(4);
    expect(asked).toHaveLength(4);
    answer = async () => Promise.reject(new Error('No'));
    await expect(pullSince(merges, LINK, 'acme/books', 1, news, { spare: true })).rejects.toThrow('No');
    expect(asked.at(-1)).toEqual({ repo: 'acme/books', number: 1, options: { spare: true } });
    answer = async () => ({ mergeableState: 'clean' }) as PullState;
    expect(await read(news, { repo: 'acme/books', number: 1 })).toBe('clean');
  });
});
