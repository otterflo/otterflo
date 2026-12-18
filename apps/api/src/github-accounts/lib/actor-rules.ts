// Who a person's write on a pull request acts as (contracts/github-accounts.md, "The rules"): the
// table, without the database. GithubAccountsService reads the link and the role, and asks here.
// Framework-free.
import { COMMENT_ACTIONS, type GithubAction, PERSON_ONLY_ACTIONS } from '../../github/lib/github-actor.js';

/** The person's link under the server's provider: `none` when they never connected, or connected under another provider. */
export type LinkState = 'active' | 'needs_reconnect' | 'none';

export interface RuleInput {
  action: GithubAction;
  link: LinkState;
  prefer?: 'app';
  /**
   * Whether the App may write for them when they aren't connected: they are the pull request's
   * conversation's person, or an owner or admin. Asked only for the actions that need it.
   */
  mayUseApp: () => Promise<boolean> | boolean;
}

export type RuleOutcome = { actsAs: 'person' | 'app' | 'none' } | { refused: 'github_reconnect' | 'github_account_required' };

/**
 * The rules' table. Nothing switches identity on its own: a connected person whose link needs
 * reconnecting is told so (`github_reconnect`) unless they asked for the App (`prefer: "app"`),
 * and Approve or Request changes never go through the App.
 */
export async function decide(input: RuleInput): Promise<RuleOutcome> {
  const { action, link, prefer } = input;
  const own = link === 'active' && prefer !== 'app';
  if (action === 'mark_viewed') return { actsAs: own ? 'person' : 'none' };
  if (own) return { actsAs: 'person' };
  if (link === 'needs_reconnect' && prefer !== 'app') return { refused: 'github_reconnect' };
  if (PERSON_ONLY_ACTIONS.includes(action)) return { refused: 'github_account_required' };
  if (COMMENT_ACTIONS.includes(action)) return { actsAs: 'app' };
  return (await input.mayUseApp()) ? { actsAs: 'app' } : { refused: 'github_account_required' };
}
