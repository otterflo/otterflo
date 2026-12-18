// Who a write on a pull request acts as (contracts/github-accounts.md, "Choosing the actor"): the
// person through their own GitHub account, the workspace's App, or nobody (kept in Otterflo only).
// GithubAccountsService.actorFor answers it; agents never ask, their calls are the App's.
// stream A fills this in (specs/github-accounts.md)

export type GithubAction =
  /** A comment in the pull request's conversation. */
  | 'comment'
  /** A new comment thread on a line. */
  | 'line_comment'
  /** A reply in a thread. */
  | 'reply'
  /** A review submitted as Comment. */
  | 'review_comment'
  | 'approve'
  | 'request_changes'
  /** Resolve or unresolve a thread. */
  | 'resolve'
  | 'mark_viewed'
  | 'request_reviewers'
  /** Title and description. */
  | 'edit'
  /** Close or reopen. */
  | 'close'
  | 'update_branch'
  | 'merge'
  | 'auto_merge';

export type GithubActor =
  | { kind: 'person'; userId: string; name: string; login: string; linkId: string }
  | { kind: 'app'; userId: string | null; name: string; attribution: string | null; runId: string | null }
  /** `mark_viewed`, kept in Otterflo only. */
  | { kind: 'none'; userId: string };

export interface ActorInput {
  user: { userId: string; name: string };
  workspaceId: string;
  action: GithubAction;
  /**
   * The pull request's conversation's person (its branch's `started_by`, or its chat's person), or
   * null for a pull request no conversation of Otterflo's made.
   */
  conversationPersonId: string | null;
  /** The person asked to go through the App after GitHub refused them as themselves. */
  prefer?: 'app';
}
