/*
 * The person's own GitHub account as the product API answers it (contracts/github-accounts.md,
 * "REST (product API)"). No token ever reaches the browser: these are the only fields there are.
 */

/** Why sign-in isn't available on this server (`available: false`). */
export type GithubUnavailableReason = "github_not_set_up" | "no_oauth_client" | "service_off" | "cloud_unreachable";

/** `GET /v1/me/github`. */
export interface GithubAccount {
  available: boolean;
  reason: GithubUnavailableReason | null;
  provider: "direct" | "cloud" | "fake" | null;
  connection: GithubAccountConnection | null;
}

export interface GithubAccountConnection {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  githubUserId: string;
  connectedAt: string;
  status: "active" | "needs_reconnect";
  statusReason: null | "revoked" | "expired" | "refresh_failed";
}

/** `?github_account=error&code=<code>` on the way back from GitHub ("Callback error codes"). */
export type GithubCallbackCode = "denied" | "expired" | "wrong_person" | "github_account_in_use" | "github_unavailable" | "failed";
