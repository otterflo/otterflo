// Who a write on a pull request acts as (contracts/github-accounts.md, "Choosing the actor"): the
// person through their own GitHub account, the workspace's App, or nobody (kept in Otterflo only).
// GithubAccountsService.actorFor answers it; agents never ask, their calls are the App's.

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

/** The person's actor: their own GitHub account through their link. */
export type PersonActor = Extract<GithubActor, { kind: 'person' }>;

/** A comment, a reply or a Comment review: through the App for someone not connected, it ends with "<name> via Otterflo". */
export const COMMENT_ACTIONS: readonly GithubAction[] = ['comment', 'line_comment', 'reply', 'review_comment'];

/** Approve and Request changes: a person's own account only, never the App. */
export const PERSON_ONLY_ACTIONS: readonly GithubAction[] = ['approve', 'request_changes'];

/**
 * Each action's words (contracts/github-accounts.md, "Errors"): `asYourself` ends "Connect GitHub to
 * … as yourself."; `can` ends "Your GitHub account alexmorgan can't … in acme/api.".
 */
export const ACTION_WORDS: Record<GithubAction, { asYourself: string; can: string }> = {
  comment: { asYourself: 'comment', can: 'comment' },
  line_comment: { asYourself: 'comment', can: 'comment' },
  reply: { asYourself: 'reply', can: 'reply' },
  review_comment: { asYourself: 'review', can: 'review' },
  approve: { asYourself: 'approve', can: 'approve' },
  request_changes: { asYourself: 'request changes', can: 'request changes' },
  resolve: { asYourself: 'resolve threads', can: 'resolve threads' },
  mark_viewed: { asYourself: 'mark files viewed', can: 'mark files viewed' },
  request_reviewers: { asYourself: 'request reviewers', can: 'request reviewers' },
  edit: { asYourself: 'edit this pull request', can: 'edit pull requests' },
  close: { asYourself: 'close or reopen this pull request', can: 'close or reopen pull requests' },
  update_branch: { asYourself: 'update this branch', can: 'update branches' },
  merge: { asYourself: 'merge this pull request', can: 'merge' },
  auto_merge: { asYourself: 'turn on auto-merge', can: 'turn on auto-merge' },
};

/** What the App's comments for a person end with, and how Otterflo names them: "Alex Morgan via Otterflo". */
export function viaOtterflo(name: string): string {
  return `${name.trim() || 'Someone'} via Otterflo`;
}

/**
 * A comment's body as it goes through the App for a person (contracts/github-accounts.md,
 * "Attribution"): their text, a rule, and "Alex Morgan via Otterflo". The person's own account and
 * agents (whose footers are github-tools.service.ts' own) get it unchanged. Otterflo names such a
 * comment from its own record, never by reading the footer, which anyone could type.
 */
export function withAttribution(body: string, actor: GithubActor): string {
  if (actor.kind !== 'app' || !actor.attribution) return body;
  return `${body.replace(/\s+$/, '')}\n\n---\n${actor.attribution}`;
}
