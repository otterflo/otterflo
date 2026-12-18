/*
 * The person's own GitHub account (contracts/github-accounts.md, "Web"): the connect bar the pull
 * request page places under its header, and the queries Settings › Connected accounts and the pull
 * request page read.
 */

/** `GET /v1/me/github` (contracts/github-accounts.md, "REST (product API)"). */
export interface GithubAccount {
  available: boolean;
  reason: "github_not_set_up" | "no_oauth_client" | "service_off" | "cloud_unreachable" | null;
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

export const githubAccountKeys = {
  all: ["me", "github"] as const,
};

/** "Comment and review as yourself" with Connect GitHub, or "Your GitHub sign-in ended"; nothing when connected. */
// stream A fills this in (specs/github-accounts.md)
export function ConnectGithubBar(_props: { returnTo: string }) {
  return null;
}

/** The person's GitHub account, `GET /v1/me/github`. */
// stream A fills this in (specs/github-accounts.md)
export function useGithubAccount(): { data: GithubAccount | undefined } {
  return { data: undefined };
}

/** Connect GitHub: `start(returnTo)` asks for GitHub's address and goes there. */
// stream A fills this in (specs/github-accounts.md)
export function useConnectGithub(): { start: (returnTo: string) => void; pending: boolean } {
  return { start: () => undefined, pending: false };
}
