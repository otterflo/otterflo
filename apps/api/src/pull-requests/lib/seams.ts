// Where the pull request page meets the two streams built beside it (contracts/pull-request-review.md,
// "Ownership": stream R consumes). Each seam is one injection token, so swapping an interim for the
// real service is one line in pull-requests.module.ts:
// - PULL_ACTORS: stream A's GithubAccountsService (`actorFor`, `canAct`, `agentActor`, `peopleByLogin`
//   and the person's account), contracts/github-accounts.md, "Choosing the actor".
// - PULL_VIEWS: stream D's GitViewsService (viewed marks by branch), through GitChangesPullViews,
//   contracts/git-changes.md, "Viewed and new to you".
// Framework-free.
import type { FileViewed } from '@otterflo/diff';
import type { ActorInput, GithubActor } from '../../github/lib/github-actor.js';

export const PULL_ACTORS = Symbol('PULL_ACTORS');

export interface Ability {
  allowed: boolean;
  actsAs: 'person' | 'app' | 'none' | null;
  reason: string | null;
}

/** The person's own GitHub account, as the page's `viewer.github` shows it. */
export interface PersonAccount {
  available: boolean;
  connected: boolean;
  login: string | null;
  needsReconnect: boolean;
}

export interface PullActors {
  /** Who a person's write acts as; throws the refusals (`github_account_required`, `github_reconnect`). */
  actorFor(input: ActorInput): Promise<GithubActor>;
  /** `actorFor` without throwing, for the page's buttons. */
  canAct(input: ActorInput): Promise<Ability>;
  /** An agent's calls: the App, for the run's person. */
  agentActor(run: { id: string; agent: { name: string }; startedBy: { userId: string; name: string } }): GithubActor;
  /** The workspace's members whose active link has one of these logins. */
  peopleByLogin(workspaceId: string, logins: readonly string[]): Promise<Map<string, { userId: string; name: string }>>;
  account(userId: string): Promise<PersonAccount>;
}

export const PULL_VIEWS = Symbol('PULL_VIEWS');

export interface PullViews {
  /** Marks one file viewed (or not) at its blob, for one person on one branch. */
  mark(input: { userId: string; mountId: string; branch: string; path: string; blobSha: string; viewed: boolean }): Promise<FileViewed>;
  /** The person's marks on these files: viewed while the blob is the one marked, stale once it changed. */
  marks(input: { userId: string; mountId: string; branch: string; files: ReadonlyArray<{ path: string; blobSha: string | null }> }): Promise<Record<string, FileViewed>>;
}
