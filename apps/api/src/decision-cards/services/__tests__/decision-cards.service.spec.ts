import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import type { Approval } from '../../../approvals/entities/approval.entity.js';
import type { MergeCardPull } from '../../../github/lib/merge-cards.js';
import { DecisionCardsService } from '../decision-cards.service.js';

const NOW = Date.now();
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

/** A pending merge card, read `seconds` ago (never, with null). */
const mergeCard = (number: number, seconds: number | null): Approval =>
  ({
    id: `a-${number}`,
    runId: 'r-1',
    workspaceId: 'w-1',
    requestedFor: 'u-alex',
    tool: 'ask_to_merge',
    status: 'pending',
    input: { repo: 'acme/web', number, headSha: 'abc1234' },
    card: { kind: 'ask_to_merge', key: `acme/web#${number}`, mountId: 'm-1', pullRequest: null, checkedAt: seconds === null ? null : ago(seconds), deliveredAt: null },
  }) as unknown as Approval;

const pullOf = (number: number): MergeCardPull =>
  ({ repo: 'acme/web', number, title: `Pull ${number}`, url: '', state: 'open', checks: 'passing', files: 1, lines: { added: 1, removed: 0 }, blocked: null, headSha: 'abc1234' }) as unknown as MergeCardPull;

function service(options: { claimed?: (id: string) => boolean } = {}) {
  const reads: number[] = [];
  const claims: string[] = [];
  const at = { now: 0, most: 0 };
  const dataSource = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "users"')) return [{ id: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null }];
      // A card is read again only once this list claimed it: another list, or another API instance, may have.
      if (sql.includes('RETURNING "id"') && sql.includes('checkedAt')) {
        const id = String(params[0]);
        claims.push(id);
        return (options.claimed ?? (() => true))(id) ? [[{ id }], 1] : [[], 0];
      }
      return [];
    },
  } as unknown as DataSource;
  const github = {
    mergeView: async (_person: unknown, _mountId: string, number: number) => {
      at.now += 1;
      at.most = Math.max(at.most, at.now);
      await sleep(5);
      at.now -= 1;
      reads.push(number);
      return pullOf(number);
    },
  };
  const none = {} as never;
  const cards = new DecisionCardsService(dataSource, none, none, none, none, none, none, none, none, none, github as never, none);
  return { cards, reads, claims, at };
}

describe('merge cards kept current (contracts/agent-swarms.md, "Asking the person")', () => {
  it('reads at most 10 cards again per list, the longest unread first, a few at a time, and none read in the last 30 seconds', async () => {
    const { cards, reads, at } = service();
    // 200 open merge cards: two read a moment ago, the rest a while ago, and one never.
    const listed = [mergeCard(1, 5), mergeCard(2, 10), ...Array.from({ length: 197 }, (_, i) => mergeCard(i + 3, 60 + i)), mergeCard(200, null)];
    await cards.refresh(listed);
    expect(reads).toHaveLength(10);
    expect([...reads].sort((a, b) => a - b)).toEqual([191, 192, 193, 194, 195, 196, 197, 198, 199, 200]);
    expect(at.most).toBeLessThanOrEqual(4);
    // What it read is on the cards it returns; the others keep what they said.
    expect(listed.find((card) => card.id === 'a-200')!.card).toMatchObject({ pullRequest: { number: 200, state: 'open' } });
    expect(listed.find((card) => card.id === 'a-3')!.card).toMatchObject({ pullRequest: null });
  });

  it('leaves a card another list claimed first, and reads nothing when every card is current', async () => {
    const { cards, reads, claims } = service({ claimed: (id) => id !== 'a-2' });
    await cards.refresh([mergeCard(1, 120), mergeCard(2, 90)]);
    expect(claims).toEqual(expect.arrayContaining(['a-1', 'a-2']));
    expect(reads).toEqual([1]);
    const fresh = service();
    await fresh.cards.refresh([mergeCard(1, 1), mergeCard(2, 29)]);
    expect(fresh.claims).toEqual([]);
    expect(fresh.reads).toEqual([]);
  });
});
