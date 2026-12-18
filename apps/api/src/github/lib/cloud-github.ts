// GitHub through Otterflo Cloud (contracts/cloud-services.md, "GitHub: the `cloud` provider"): the
// wire's names, the cloud's refusals as the provider's errors, and the words people read when an
// install comes back refused. Framework-free.
import { AppError, unavailable } from '../../common/lib/errors.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { ProviderError, type ProviderErrorDetail } from './github-provider.js';

/** On every answer of the REST pass-through that is GitHub's own, so its 404 is told apart from the cloud's. */
export const GITHUB_UPSTREAM_HEADER = 'otterflo-upstream';

/** The server's setup route, under `API_PUBLIC_URL`: where an install session sends the browser back. */
export const GITHUB_SETUP_PATH = '/v1/github/setup';

/** Why an install session failed (the cloud's `INSTALL_SESSION_ERRORS`). */
export const INSTALL_SESSION_ERRORS = [
  'installation_in_use',
  'not_your_installation',
  'oauth_missing',
  'oauth_refused',
  'installation_not_found',
  'install_requested',
  'expired',
  'github_unavailable',
] as const;
export type InstallSessionError = (typeof INSTALL_SESSION_ERRORS)[number];

/** `GET /v1/github/install-sessions/:id`. */
export interface InstallSession {
  id: string;
  status: 'pending' | 'bound' | 'failed' | 'expired';
  setupAction: string | null;
  installation: { installationId: string; account: { login: string; type: string }; repositorySelection: string; suspended: boolean } | null;
  verifiedPerson: boolean;
  error: InstallSessionError | null;
  expiresAt: string;
}

/** The server's callback for people's GitHub sign-ins, under `API_PUBLIC_URL` (contracts/github-accounts.md, "Signing in"). */
export const GITHUB_PERSON_CALLBACK_PATH = '/v1/me/github/callback';

/** Why a person session failed (the connect service's), as the server's callback codes say them. */
export const PERSON_SESSION_ERRORS = ['denied', 'expired', 'github_account_in_use', 'github_unavailable', 'failed'] as const;
export type PersonSessionError = (typeof PERSON_SESSION_ERRORS)[number];

/** A person's GitHub connection at Otterflo Cloud: never its token. */
export interface CloudPersonConnection {
  id: string;
  serverUserId: string;
  githubUserId: string;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  status: 'active' | 'revoked' | 'expired';
  connectedAt: string;
}

/** `GET /v1/github/people/sessions/:id`. */
export interface CloudPersonSession {
  id: string;
  status: 'pending' | 'connected' | 'failed' | 'expired';
  error: string | null;
  connection: CloudPersonConnection | null;
}

/** `GET /v1/github/installations`: one installation bound to a workspace of this server. */
export interface CloudInstallation {
  installationId: string;
  workspaceId: string;
  account: { login: string; type: string };
  repositorySelection: string;
  suspended: boolean;
  boundAt: string;
}

/** What the browser's return says when an install failed (`?github=error&reason=`), in people's words. */
export function installErrorMessage(error: string | null | undefined, login: string | null = null): string {
  switch (error) {
    case 'installation_in_use':
      return `${login ?? 'This GitHub account'} is linked to another Otterflo workspace. Remove it there first.`;
    case 'not_your_installation':
      return "Your GitHub account can't open that installation.";
    case 'oauth_missing':
    case 'oauth_refused':
      return "GitHub didn't confirm who installed the App. Try again.";
    case 'installation_not_found':
      return "GitHub doesn't know that installation any more. Install the App again.";
    case 'install_requested':
      return 'GitHub asked an owner of the account to approve the install. Connect GitHub again once they have.';
    case 'expired':
      return 'The install link expired. Start again from Otterflo.';
    case 'github_unavailable':
      return "GitHub can't be reached right now. Try again shortly.";
    default:
      return "GitHub didn't confirm the installation.";
  }
}

const NOT_LINKED = "This server isn't linked to Otterflo Cloud, so GitHub through it is off. A server admin can link it again in Settings › Otterflo Cloud.";
const SERVICE_OFF = 'GitHub through Otterflo Cloud is off on this server. A server admin can turn it on in Settings › Otterflo Cloud.';
const PLAN_LIMIT = "This server's plan has used its GitHub calls for the month. A server admin can change the plan on app.otterflo.com.";
const LINK_GONE = "GitHub isn't connected for this workspace through Otterflo Cloud any more. An owner or admin installs the App again in Plugins.";
const UNREACHABLE = "Otterflo Cloud can't be reached right now. Try again shortly.";

/**
 * A refusal or failure of Otterflo Cloud's GitHub service as the provider's error. GitHub's own
 * answers never come here (they carry `Otterflo-Upstream`); these are the cloud's: unreachable and
 * 5xx are transient; a repo the App can't see, or that moved, is GitHub's 404 to the callers; the
 * rest answer the API's request with the cloud's reason (`problem`).
 */
export function cloudProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (!(error instanceof CloudError)) return new ProviderError(0, error instanceof Error ? error.message : String(error));
  const reason = typeof error.details?.reason === 'string' ? error.details.reason : null;
  // The cloud's code and reason, and its wait, for callers that word a refusal themselves.
  const detail: ProviderErrorDetail = {
    code: error.code,
    ...(reason ? { reason } : {}),
    ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    // For error reports: the same refusal in the cloud's own reports (contracts/product-api.md, "Error tracking").
    ...(error.requestId ? { requestId: error.requestId } : {}),
  };
  if (error.status === 0) return new ProviderError(0, error.message, unavailable(UNREACHABLE), detail);
  if (error.code === 'plan_limit') return new ProviderError(403, error.message, new AppError('plan_limit', PLAN_LIMIT, 403, { service: 'github', ...(error.details ?? {}) }), detail);
  if (error.code === 'service_off') return new ProviderError(403, error.message, new AppError('service_off', SERVICE_OFF, 403), detail);
  if (error.status === 401 || error.code === 'not_linked' || error.code === 'server_mismatch') return new ProviderError(409, error.message, unavailable(NOT_LINKED), detail);
  if (error.status === 426) return new ProviderError(409, error.message, new AppError('upgrade_required', error.message, 503), detail);
  if (error.status === 429) return new ProviderError(429, error.message, new AppError('rate_limited', error.message, 429), detail);
  if (error.status >= 500) return new ProviderError(error.status, error.message, unavailable(error.message), detail);
  if (error.status === 404) {
    if (reason === 'repository_not_reachable' || reason === 'other_account' || reason === 'moved') return new ProviderError(404, error.message, null, detail);
    if (reason === 'not_allowlisted') return new ProviderError(501, error.message, null, detail);
    return new ProviderError(409, error.message, unavailable(LINK_GONE), detail);
  }
  if (error.code === 'installation_in_use') return new ProviderError(409, error.message, null, detail);
  // A person's connection ended at the cloud (contracts/github-accounts.md, "Otterflo Cloud's side").
  if (error.code === 'person_revoked') return new ProviderError(401, error.message, new AppError('github_reconnect', 'Your GitHub sign-in ended. Connect GitHub again to act as yourself.', 401), detail);
  // The rest (`403 missing_capability`: the App's new permissions not accepted yet) are the caller's to word.
  return new ProviderError(error.status, error.message, null, detail);
}
