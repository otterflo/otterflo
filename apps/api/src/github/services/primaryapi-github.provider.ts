import { Injectable } from '@nestjs/common';
import { type GithubProvider, ProviderError, type WebhookDelivery } from '../lib/github-provider.js';

const NOT_BUILT = "PrimaryAPI's GitHub connection isn't built into Otterflo yet. Use GITHUB_PROVIDER=direct.";

/**
 * Placeholder for the PrimaryAPI provider (contracts/github.md, "Providers"). Nothing here calls
 * PrimaryAPI yet; with `GITHUB_PROVIDER=primaryapi`, GitHub stays off (`configured` is false).
 *
 * The plan, for whoever builds it:
 * - **Linking.** PrimaryAPI owns consent: `installUrl` sends the owner or admin to PrimaryAPI's
 *   connect page for its GitHub App connection, and `confirmLink` reads back the connection.
 * - **Acting as.** User-to-server tokens (`actsAs: 'person'`): pull requests and comments show as
 *   the person whose connection serves the call (the run's person when they connected, else the
 *   one who linked the workspace). Commits stay authored as "<agent> for <person>".
 * - **(a) Git.** `gitUpstream` answers PrimaryAPI's own git proxy URL and a credential for this
 *   run, so GitHub tokens never leave PrimaryAPI; Otterflo's runner proxy, mirror, branch rule and
 *   push approvals stay as they are, in front of it.
 * - **(b) REST.** The calls go to PrimaryAPI's GitHub capabilities (repos_read, repos_manage,
 *   pull_requests_manage, issues, actions_manage) instead of GitHub.
 * - **(c) Webhooks.** PrimaryAPI forwards GitHub's events, signed with its own key: `readWebhook`
 *   checks that signature and returns the same `{ deliveryId, event, payload }`.
 */
@Injectable()
export class PrimaryApiGithubProvider implements GithubProvider {
  readonly id = 'primaryapi' as const;
  readonly actsAs = 'person' as const;
  readonly configured = false;

  installUrl(): string {
    throw new ProviderError(501, NOT_BUILT);
  }

  confirmLink(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  gitUpstream(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  repositories(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  repository(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  branchExists(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  openPullFrom(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  openPull(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  checks(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  comment(): never {
    throw new ProviderError(501, NOT_BUILT);
  }

  readWebhook(): WebhookDelivery | null {
    return null;
  }
}
