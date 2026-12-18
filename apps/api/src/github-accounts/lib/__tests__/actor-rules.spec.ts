import { describe, expect, it } from 'vitest';
import type { GithubAction } from '../../../github/lib/github-actor.js';
import { decide, type LinkState } from '../actor-rules.js';

const PERSON_ONLY: GithubAction[] = ['approve', 'request_changes'];
const COMMENTS: GithubAction[] = ['comment', 'line_comment', 'reply', 'review_comment'];
const OTHER_WRITES: GithubAction[] = ['resolve', 'request_reviewers', 'edit', 'close', 'update_branch', 'merge', 'auto_merge'];
const ALL: GithubAction[] = [...PERSON_ONLY, ...COMMENTS, ...OTHER_WRITES, 'mark_viewed'];
const LINKS: LinkState[] = ['active', 'needs_reconnect', 'none'];

/** The contract's table (contracts/github-accounts.md, "The rules"), cell by cell. */
function expected(action: GithubAction, link: LinkState, prefer: 'app' | undefined, mayUseApp: boolean) {
  if (action === 'mark_viewed') return { actsAs: link === 'active' && !prefer ? 'person' : 'none' };
  if (link === 'active' && !prefer) return { actsAs: 'person' };
  if (link === 'needs_reconnect' && !prefer) return { refused: 'github_reconnect' };
  if (PERSON_ONLY.includes(action)) return { refused: 'github_account_required' };
  if (COMMENTS.includes(action)) return { actsAs: 'app' };
  return mayUseApp ? { actsAs: 'app' } : { refused: 'github_account_required' };
}

describe('who a write on a pull request acts as', () => {
  for (const action of ALL) {
    for (const link of LINKS) {
      for (const prefer of [undefined, 'app'] as const) {
        for (const mayUseApp of [true, false]) {
          it(`${action}, link ${link}, prefer ${prefer ?? '-'}, ${mayUseApp ? 'their conversation, an owner or admin' : 'another member'}`, async () => {
            const outcome = await decide({ action, link, ...(prefer ? { prefer } : {}), mayUseApp: () => mayUseApp });
            expect(outcome).toEqual(expected(action, link, prefer, mayUseApp));
          });
        }
      }
    }
  }

  it('asks who the person is only for the App writes that depend on it', async () => {
    let asked = 0;
    const mayUseApp = () => {
      asked += 1;
      return true;
    };
    await decide({ action: 'approve', link: 'none', mayUseApp });
    await decide({ action: 'comment', link: 'none', mayUseApp });
    await decide({ action: 'merge', link: 'active', mayUseApp });
    await decide({ action: 'mark_viewed', link: 'none', mayUseApp });
    expect(asked).toBe(0);
    await decide({ action: 'merge', link: 'none', mayUseApp });
    expect(asked).toBe(1);
  });

  it('never falls back to the App by itself when the sign-in ended', async () => {
    for (const action of [...COMMENTS, ...OTHER_WRITES]) {
      expect(await decide({ action, link: 'needs_reconnect', mayUseApp: () => true })).toEqual({ refused: 'github_reconnect' });
    }
  });
});
