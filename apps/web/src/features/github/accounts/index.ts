/*
 * The person's own GitHub account (contracts/github-accounts.md, "Web"): the connect bar the pull
 * request page places under its header, the card Settings › Connected accounts shows, and the
 * queries both read.
 */

export type { GithubAccount, GithubAccountConnection, GithubCallbackCode, GithubUnavailableReason } from "./types";
export {
  disconnectGithub,
  githubAccountKeys,
  githubAccountQuery,
  requestGithubConnect,
  useConnectGithub,
  useDisconnectGithub,
  useGithubAccount,
} from "./api";
export { ConnectGithubBar, GithubConnectBar } from "./connect-bar";
export { DisconnectGithubDialog, GithubAccountCard, GithubAccountCardSkeleton } from "./github-account-card";
export { useGithubComingBack } from "./coming-back";
export { githubCardState, type GithubCardState } from "./words";
