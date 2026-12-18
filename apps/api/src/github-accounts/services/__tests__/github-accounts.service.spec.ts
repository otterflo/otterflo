import { describe, expect, it } from 'vitest';
import type { GithubAction } from '../../../github/lib/github-actor.js';
import { GithubAccountsService } from '../github-accounts.service.js';

const ACTIONS: GithubAction[] = [
  'comment',
  'line_comment',
  'reply',
  'review_comment',
  'approve',
  'request_changes',
  'resolve',
  'mark_viewed',
  'request_reviewers',
  'edit',
  'close',
  'update_branch',
  'merge',
  'auto_merge',
];
const COMMENTS = ['comment', 'line_comment', 'reply', 'review_comment'];

type Link = { id: string; login: string; status: 'active' | 'needs_reconnect' } | null;
type Role = 'owner' | 'admin' | 'member' | 'admin,member';

function service(link: Link, role: Role | null) {
  const links = { findOne: async () => (link ? { ...link, userId: 'u1', provider: 'fake' } : null) };
  const members = { findOne: async () => (role ? { role } : null) };
  const provider = { id: 'fake' };
  return new GithubAccountsService(links as never, members as never, provider as never, {} as never, {} as never, {} as never, { on: () => undefined } as never, {
    sealer: () => ({}),
  } as never);
}

const input = (action: GithubAction, conversationPersonId: string | null, prefer?: 'app') => ({
  user: { userId: 'u1', name: 'Alex Morgan' },
  workspaceId: 'w1',
  action,
  conversationPersonId,
  ...(prefer ? { prefer } : {}),
});

describe('actorFor and canAct', () => {
  const connected: Link = { id: 'l1', login: 'alexmorgan', status: 'active' };
  const ended: Link = { id: 'l1', login: 'alexmorgan', status: 'needs_reconnect' };

  for (const action of ACTIONS) {
    for (const [label, link] of [
      ['connected', connected],
      ['needing reconnect', ended],
      ['not connected', null],
    ] as const) {
      for (const [who, role, conversation] of [
        ["the conversation's person", 'member', 'u1'],
        ['an owner', 'owner', null],
        ['an admin', 'admin,member', null],
        ['a member', 'member', 'u2'],
      ] as const) {
        for (const prefer of [undefined, 'app'] as const) {
          it(`${action}: ${label}, ${who}${prefer ? ', preferring the App' : ''}`, async () => {
            const accounts = service(link, role);
            const own = link?.status === 'active' && !prefer;
            const mayUseApp = who !== 'a member';
            const can = await accounts.canAct(input(action, conversation, prefer));
            if (action === 'mark_viewed') {
              expect(can).toEqual({ allowed: true, actsAs: own ? 'person' : 'none', reason: null });
              expect(await accounts.actorFor(input(action, conversation, prefer))).toEqual(own ? { kind: 'person', userId: 'u1', name: 'Alex Morgan', login: 'alexmorgan', linkId: 'l1' } : { kind: 'none', userId: 'u1' });
              return;
            }
            if (own) {
              expect(can).toEqual({ allowed: true, actsAs: 'person', reason: null });
              expect(await accounts.actorFor(input(action, conversation, prefer))).toEqual({ kind: 'person', userId: 'u1', name: 'Alex Morgan', login: 'alexmorgan', linkId: 'l1' });
              return;
            }
            const reconnect = link?.status === 'needs_reconnect' && !prefer;
            const app = !reconnect && (COMMENTS.includes(action) || (action !== 'approve' && action !== 'request_changes' && mayUseApp));
            if (app) {
              expect(can).toEqual({ allowed: true, actsAs: 'app', reason: null });
              expect(await accounts.actorFor(input(action, conversation, prefer))).toEqual({ kind: 'app', userId: 'u1', name: 'Alex Morgan', attribution: 'Alex Morgan via Otterflo', runId: null });
              return;
            }
            const code = reconnect ? 'github_reconnect' : 'github_account_required';
            expect(can).toEqual({ allowed: false, actsAs: null, reason: code });
            const refused = await accounts.actorFor(input(action, conversation, prefer)).catch((error: unknown) => error);
            expect(refused).toMatchObject({ code });
            expect((refused as { getStatus(): number }).getStatus()).toBe(reconnect ? 401 : 403);
          });
        }
      }
    }
  }

  it('words the refusals by action', async () => {
    const accounts = service(null, 'member');
    await expect(accounts.actorFor(input('approve', null))).rejects.toMatchObject({ message: 'Connect GitHub to approve as yourself.' });
    await expect(accounts.actorFor(input('merge', 'u2'))).rejects.toMatchObject({ message: 'Connect GitHub to merge this pull request as yourself.' });
    await expect(service(ended, 'owner').actorFor(input('comment', 'u1'))).rejects.toMatchObject({ message: 'Your GitHub sign-in ended. Connect GitHub again to act as yourself.' });
  });

  it('a person outside the workspace gets the App only for their own conversation', async () => {
    expect((await service(null, null).canAct(input('merge', null))).allowed).toBe(false);
    expect((await service(null, null).canAct(input('merge', 'u1'))).actsAs).toBe('app');
  });

  it("an agent's run acts as the App, named for its person, with its own footer", () => {
    expect(service(null, null).agentActor({ id: 'r1', agent: { name: 'Claude Code' }, startedBy: { userId: 'u1', name: 'Alex Morgan' } })).toEqual({
      kind: 'app',
      userId: 'u1',
      name: 'Claude Code for Alex Morgan',
      attribution: null,
      runId: 'r1',
    });
  });
});

describe('whether people can connect here', () => {
  const accountsWith = (provider: object, oauth: object | null) =>
    new GithubAccountsService({} as never, {} as never, provider as never, {} as never, {} as never, { oauth: () => oauth } as never, { on: () => undefined } as never, {
      sealer: () => ({}),
    } as never);

  it("says GitHub isn't set up without an App, and asks for the OAuth client without one", async () => {
    expect(await accountsWith({ id: 'direct', isConfigured: async () => false }, null).unavailableReason()).toBe('github_not_set_up');
    expect(await accountsWith({ id: 'direct', isConfigured: async () => true }, null).unavailableReason()).toBe('no_oauth_client');
    expect(await accountsWith({ id: 'direct', isConfigured: async () => true }, {}).unavailableReason()).toBeNull();
  });
});
