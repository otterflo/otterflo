import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { workspaceUrl } from '../../common/lib/app-links.js';
import { conflict, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { GithubRepositoryDto, GithubStatusDto } from '../dto/github.dto.js';
import { GithubInstallation } from '../entities/github-installation.entity.js';
import { RepoMount } from '../entities/repo-mount.entity.js';
import { installErrorMessage } from '../lib/cloud-github.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { GITHUB_LIMITS } from '../lib/github-types.js';
import { Keyring, type MacKeys } from '../../encryption/lib/keyring.js';
import { readSetupState, signSetupState } from '../lib/github-tokens.js';
import { providerProblem } from '../lib/provider-errors.js';
import { requestedByOf } from '../../plugins/lib/connect-client.js';
import { CloudGithubProvider } from './cloud-github.provider.js';

/** What the provider's setup redirect brings back. */
export interface SetupQuery {
  installation_id?: string;
  setup_action?: string;
  state?: string;
  code?: string;
  /** Otterflo Cloud's install session (the `cloud` provider). */
  cloud_session?: string;
  /** Why the cloud's install failed (`installation_in_use`, …). */
  error?: string;
}

/** Why GitHub can't serve this server now, in the plugins catalog's words (contracts/plugins.md, "The catalog"). */
export type GithubOffReason = 'github_not_set_up' | 'service_off' | 'plan_limit' | 'cloud_unreachable';

const NOT_SET_UP = "GitHub isn't set up on this server. Its operator sets GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH and GITHUB_WEBHOOK_SECRET.";
const CLOUD_NOT_SET_UP =
  "GitHub isn't set up on this server. A server admin can link it to Otterflo Cloud with GitHub on (Settings › Otterflo Cloud), or its operator can register a GitHub App of its own.";

/** The workspace's link as the provider's calls take it. */
export const linkOf = (installation: GithubInstallation): GithubLink => ({ installationId: installation.installationId, workspaceId: installation.workspaceId });

/**
 * A workspace's link to GitHub (contracts/github.md, "Install"): the install link,
 * the provider's setup redirect, and forgetting it. One per workspace.
 */
@Injectable()
export class GithubInstallationsService {
  private readonly logger = new Logger(GithubInstallationsService.name);
  /** The install link's state: signed with the keyring's newest key, read with any. */
  private readonly stateKeys: MacKeys;

  constructor(
    @InjectRepository(GithubInstallation) private readonly installations: Repository<GithubInstallation>,
    @InjectRepository(RepoMount) private readonly mounts: Repository<RepoMount>,
    private readonly access: WorkspaceAccessService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly agentFiles: AgentFilesNotifier,
    keyring: Keyring,
  ) {
    this.stateKeys = keyring.macKeys('github-setup-state');
  }

  /** The provider can serve workspaces now (the cloud provider: while the server is linked with `github` on). */
  isConfigured(): Promise<boolean> {
    return this.provider.isConfigured();
  }

  /** 503 unless the provider can serve workspaces. */
  async requireConfigured(): Promise<void> {
    if (await this.provider.isConfigured()) return;
    throw unavailable(this.provider.id === 'cloud' ? CLOUD_NOT_SET_UP : NOT_SET_UP);
  }

  /**
   * Why GitHub is off or limited here, or null: `github_not_set_up` (no App of this server's, and
   * no link with `github`), `service_off`, `plan_limit` (REST calls only), `cloud_unreachable`.
   */
  async offReason(): Promise<GithubOffReason | null> {
    if (this.provider instanceof CloudGithubProvider) return this.provider.reason();
    return (await this.provider.isConfigured()) ? null : 'github_not_set_up';
  }

  /** The workspace's link, if it has one, made by the provider configured now. */
  async forWorkspace(workspaceId: string): Promise<GithubInstallation | null> {
    const found = await this.installations.findOne({ where: { workspaceId }, relations: { installer: true } });
    return found && found.provider === this.provider.id ? found : null;
  }

  /** Whether the workspace's link is `installationId` and isn't suspended. */
  connected(installation: GithubInstallation | null, installationId: string): boolean {
    return !!installation && installation.installationId === installationId && !installation.suspendedAt;
  }

  async status(actor: Actor, workspaceId: string): Promise<GithubStatusDto> {
    await this.access.membership(actor, workspaceId);
    const configured = await this.provider.isConfigured();
    const installation = configured ? await this.forWorkspace(workspaceId) : null;
    return {
      configured,
      provider: this.provider.id,
      actsAs: this.provider.actsAs,
      reason: await this.offReason(),
      installation: installation
        ? {
            id: installation.installationId,
            account: { login: installation.accountLogin, type: installation.accountType },
            repositorySelection: installation.repositorySelection,
            suspended: !!installation.suspendedAt,
            installedBy: installation.installer ? { userId: installation.installer.id, name: displayName(installation.installer) } : null,
            createdAt: installation.createdAt,
          }
        : null,
    };
  }

  /** The provider's install page, with a signed state naming the workspace and the person. */
  async installLink(actor: Actor, workspaceId: string): Promise<{ url: string }> {
    await this.access.requireAdmin(actor, workspaceId, 'connect GitHub');
    await this.requireConfigured();
    if (await this.forWorkspace(workspaceId)) throw conflict('This workspace is connected to GitHub already. Disconnect it first to install the App somewhere else.');
    const state = signSetupState(this.stateKeys.sign, {
      workspaceId,
      userId: actor.userId,
      exp: Math.floor(Date.now() / 1000) + GITHUB_LIMITS.stateSeconds,
    });
    try {
      return { url: await this.provider.installUrl({ state, workspaceId, requestedBy: requestedByOf(actor) }) };
    } catch (error) {
      throw providerProblem(error, "GitHub's install link can't be made.");
    }
  }

  /**
   * The setup redirect: checks the state, who installed the App (the provider proves it when it
   * can), and the installation, then saves it. Returns where the browser goes next.
   */
  async setup(actor: Actor, query: SetupQuery): Promise<string> {
    // GitHub's page in the Plugins activity of the state's workspace once it is known; before that,
    // the web app's old `/settings/plugins` address, which it sends to the last workspace this
    // browser used and on to GitHub's page (contracts/web-addresses.md, "Redirects").
    let slug: string | null = null;
    const back = (outcome: string) =>
      slug ? workspaceUrl(this.env.WEB_URL, slug, `/plugins/github?${outcome}`) : `${this.env.WEB_URL.replace(/\/+$/, '')}/settings/plugins?${outcome}`;
    const failed = (reason: string) => back(`github=error&reason=${encodeURIComponent(reason)}`);
    if (!(await this.provider.isConfigured())) return failed("GitHub isn't set up on this server.");
    const installationId = query.installation_id?.trim() ?? '';
    const cloudSession = this.provider.id === 'cloud' ? query.cloud_session?.trim().slice(0, 200) || undefined : undefined;
    // Otterflo Cloud bound the installation to the workspace before sending the browser here: a
    // return this server refuses lets it go again, unless the workspace already had it.
    const release = async () => {
      if (!cloudSession || !this.provider.forget || !/^[0-9]{1,20}$/.test(installationId)) return;
      const signed = readSetupState(this.stateKeys.verify, query.state, 0);
      if (!signed || (await this.installations.findOneBy({ workspaceId: signed.workspaceId, installationId }))) return;
      await this.provider.forget({ installationId, workspaceId: signed.workspaceId }).catch((error: unknown) => {
        this.logger.warn(`GitHub installation ${installationId} wasn't released at Otterflo Cloud: ${error instanceof Error ? error.message : String(error)}`);
      });
    };
    const state = readSetupState(this.stateKeys.verify, query.state);
    // The cloud's install failed (taken by another workspace, GitHub refused…): nothing was bound here.
    if (cloudSession && query.error) {
      const signed = state ?? readSetupState(this.stateKeys.verify, query.state, 0);
      if (signed && signed.userId === actor.userId) slug = await this.slugOf(signed.workspaceId);
      let login: string | null = null;
      if (query.error === 'installation_in_use' && signed && this.provider instanceof CloudGithubProvider) {
        login = (await this.provider.session(signed.workspaceId, cloudSession).catch(() => null))?.installation?.account.login ?? null;
      }
      // W134 reads the code and the account; `reason` stays the sentence, for anything else.
      if (query.error === 'installation_in_use') {
        const account = login ? `&account=${encodeURIComponent(login)}` : '';
        return back(`github=error&code=installation_in_use${account}&reason=${encodeURIComponent(installErrorMessage(query.error, login))}`);
      }
      return failed(installErrorMessage(query.error, login));
    }
    if (!state) {
      await release();
      return failed('The install link expired. Start again from Otterflo.');
    }
    if (state.userId !== actor.userId) {
      await release();
      return failed('Sign in as the person who started the install, then try again.');
    }
    try {
      slug = (await this.access.requireAdmin(actor, state.workspaceId, 'connect GitHub')).workspace.slug;
    } catch {
      await release();
      return failed('Only owners and admins can connect GitHub.');
    }
    if (!/^[0-9A-Za-z_-]{1,64}$/.test(installationId)) return failed("GitHub didn't say which installation it made.");
    const claimed = await this.installations.findOneBy({ installationId });
    if (claimed && claimed.workspaceId !== state.workspaceId) {
      await release();
      return failed('That GitHub installation belongs to another workspace.');
    }
    const existing = await this.installations.findOneBy({ workspaceId: state.workspaceId });
    if (existing && existing.installationId !== installationId) {
      await release();
      return failed('This workspace is connected to GitHub already.');
    }
    try {
      // Proves the person can open the installation when the provider can (the direct App with its
      // OAuth client, the cloud's install session); without that, only an installation no other
      // workspace has is taken (above).
      const info = await this.provider.confirmLink({
        installationId,
        workspaceId: state.workspaceId,
        ...(query.code ? { code: query.code } : {}),
        ...(cloudSession ? { cloudSession } : {}),
      });
      await this.installations.upsert(
        {
          workspaceId: state.workspaceId,
          provider: this.provider.id,
          installationId: info.installationId,
          accountLogin: info.account.login,
          accountType: info.account.type,
          repositorySelection: info.repositorySelection,
          suspendedAt: info.suspended ? new Date() : null,
          installedBy: actor.userId,
        },
        ['workspaceId'],
      );
      await this.agentFiles.touch(state.workspaceId, 'everyone', 'github_linked');
      return back('github=connected');
    } catch (error) {
      await release();
      if (error instanceof ProviderError) {
        this.logger.warn(`GitHub setup for workspace ${state.workspaceId}: ${error.message}`);
        if (error.transient) return failed("GitHub can't be reached right now. Try again shortly.");
        return failed(error.status === 400 || error.status === 403 ? error.message : "GitHub didn't confirm the installation.");
      }
      throw error;
    }
  }

  async remove(actor: Actor, workspaceId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'disconnect GitHub');
    const installation = await this.forWorkspace(workspaceId);
    await this.installations.delete({ workspaceId });
    await this.agentFiles.touch(workspaceId, 'everyone', 'github_removed');
    // Through Otterflo Cloud: the installation is free for another workspace. GitHub keeps the App installed.
    if (installation && this.provider.forget) {
      await this.provider.forget(linkOf(installation)).catch((error: unknown) => {
        this.logger.warn(`GitHub installation ${installation.installationId} wasn't released at Otterflo Cloud: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }

  /** The repos the link can see, for the mount picker. */
  async repositories(actor: Actor, workspaceId: string, q?: string): Promise<GithubRepositoryDto[]> {
    await this.access.requireAdmin(actor, workspaceId, 'mount repos');
    await this.requireConfigured();
    const installation = await this.forWorkspace(workspaceId);
    if (!installation) throw notFound('This workspace is not connected to GitHub. Install the App first.');
    let repos;
    try {
      repos = await this.provider.repositories(linkOf(installation), GITHUB_LIMITS.repositoriesListed);
    } catch (error) {
      throw providerProblem(error, "GitHub didn't list the App's repositories.");
    }
    const mounted = new Set((await this.mounts.find({ where: { workspaceId }, select: { repo: true } })).map((mount) => mount.repo.toLowerCase()));
    const needle = q?.trim().toLowerCase();
    return repos
      .filter((repo) => !needle || repo.repo.toLowerCase().includes(needle))
      .map((repo) => ({
        repo: repo.repo,
        private: repo.private,
        defaultBranch: repo.defaultBranch,
        mounted: mounted.has(repo.repo.toLowerCase()),
        description: repo.description ?? null,
        language: repo.language ?? null,
        pushedAt: repo.pushedAt ?? null,
      }));
  }

  /** `installation` webhooks: deleted forgets it, suspend and unsuspend mark it. True when it was known. */
  async installationEvent(action: string, installationId: string): Promise<boolean> {
    if (action === 'deleted') return !!(await this.installations.delete({ installationId })).affected;
    if (action === 'suspend' || action === 'unsuspend') {
      return !!(await this.installations.update({ installationId }, { suspendedAt: action === 'suspend' ? new Date() : null })).affected;
    }
    return false;
  }

  /**
   * `installation_repositories` (contracts/github.md, "Repos removed from the App"): a repo taken
   * from the App's repositories marks its mount removed, so it shows as disconnected (in its
   * folder and in Plugins › GitHub) and runs say they didn't get it; one given back clears the
   * mark. The mounts stay, with their branches and pull requests. True when a mount changed.
   */
  async repositoriesEvent(installationId: string, payload: Record<string, unknown>): Promise<boolean> {
    const installation = await this.byInstallationId(installationId);
    if (!installation) return false;
    const names = (list: unknown): string[] =>
      Array.isArray(list)
        ? list.flatMap((repo) => {
            const name = (repo as { full_name?: unknown } | null)?.full_name;
            return typeof name === 'string' && name.length <= 200 ? [name.toLowerCase()] : [];
          })
        : [];
    const mark = async (repos: string[], removed: boolean): Promise<number> => {
      if (!repos.length) return 0;
      const result = await this.mounts
        .createQueryBuilder()
        .update(RepoMount)
        .set({ removedFromAppAt: removed ? () => 'now()' : null })
        .where(`workspace_id = :workspaceId AND installation_id = :installationId AND lower(repo) IN (:...repos) AND removed_from_app_at IS ${removed ? 'NULL' : 'NOT NULL'}`, {
          workspaceId: installation.workspaceId,
          installationId,
          repos,
        })
        .execute();
      return result.affected ?? 0;
    };
    const removed = await mark(names(payload.repositories_removed), true);
    const added = await mark(names(payload.repositories_added), false);
    // Agents' map and "Your access" list the repos a run reaches.
    if (removed) await this.agentFiles.touch(installation.workspaceId, 'everyone', 'repo_unmounted');
    if (added) await this.agentFiles.touch(installation.workspaceId, 'everyone', 'repo_mounted');
    return removed + added > 0;
  }

  /** The workspace whose link is `installationId`, for webhooks. */
  async byInstallationId(installationId: string): Promise<GithubInstallation | null> {
    const found = await this.installations.findOneBy({ installationId });
    return found && found.provider === this.provider.id ? found : null;
  }

  private async slugOf(workspaceId: string): Promise<string | null> {
    const rows: Array<{ slug: string }> = await this.installations.manager.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.slug ?? null;
  }

  /** 400 unless the workspace has a connected link; the link. */
  async requireConnected(workspaceId: string): Promise<GithubInstallation> {
    await this.requireConfigured();
    const installation = await this.forWorkspace(workspaceId);
    if (!installation) throw invalid('This workspace is not connected to GitHub. An owner or admin installs the App first.');
    if (installation.suspendedAt) throw invalid('The GitHub App is suspended on this account. Unsuspend it on GitHub first.');
    return installation;
  }
}
