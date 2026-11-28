import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { workspaceUrl } from '../../common/lib/app-links.js';
import { conflict, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { GithubRepositoryDto, GithubStatusDto } from '../dto/github.dto.js';
import { GithubInstallation } from '../entities/github-installation.entity.js';
import { RepoMount } from '../entities/repo-mount.entity.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { GITHUB_LIMITS } from '../lib/github-types.js';
import { readSetupState, signSetupState } from '../lib/github-tokens.js';
import { providerProblem } from '../lib/provider-errors.js';

/** What the provider's setup redirect brings back. */
export interface SetupQuery {
  installation_id?: string;
  setup_action?: string;
  state?: string;
  code?: string;
}

const NOT_SET_UP = "GitHub isn't set up on this server. Its operator sets GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH and GITHUB_WEBHOOK_SECRET.";

/** The workspace's link as the provider's calls take it. */
export const linkOf = (installation: GithubInstallation): GithubLink => ({ installationId: installation.installationId, workspaceId: installation.workspaceId });

/**
 * A workspace's link to GitHub (contracts/github.md, "Install"): the install link,
 * the provider's setup redirect, and forgetting it. One per workspace.
 */
@Injectable()
export class GithubInstallationsService {
  private readonly logger = new Logger(GithubInstallationsService.name);

  constructor(
    @InjectRepository(GithubInstallation) private readonly installations: Repository<GithubInstallation>,
    @InjectRepository(RepoMount) private readonly mounts: Repository<RepoMount>,
    private readonly access: WorkspaceAccessService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
  ) {}

  get configured(): boolean {
    return this.provider.configured;
  }

  /** 503 unless the provider can serve workspaces. */
  requireConfigured(): void {
    if (!this.provider.configured) throw unavailable(NOT_SET_UP);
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
    const installation = this.provider.configured ? await this.forWorkspace(workspaceId) : null;
    return {
      configured: this.provider.configured,
      provider: this.provider.id,
      actsAs: this.provider.actsAs,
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
    this.requireConfigured();
    if (await this.forWorkspace(workspaceId)) throw conflict('This workspace is connected to GitHub already. Disconnect it first to install the App somewhere else.');
    const state = signSetupState(this.env.BETTER_AUTH_SECRET, {
      workspaceId,
      userId: actor.userId,
      exp: Math.floor(Date.now() / 1000) + GITHUB_LIMITS.stateSeconds,
    });
    try {
      return { url: this.provider.installUrl(state) };
    } catch (error) {
      throw providerProblem(error, "GitHub's install link can't be made.");
    }
  }

  /**
   * The setup redirect: checks the state, who installed the App (the provider proves it when it
   * can), and the installation, then saves it. Returns where the browser goes next.
   */
  async setup(actor: Actor, query: SetupQuery): Promise<string> {
    // Settings › Plugins of the state's workspace once it is known; before that, the web app's
    // old `/settings/…` address, which it sends to the last workspace this browser used
    // (contracts/web-addresses.md, "Redirects").
    let slug: string | null = null;
    const back = (outcome: string) =>
      slug ? workspaceUrl(this.env.WEB_URL, slug, `/settings/plugins?${outcome}`) : `${this.env.WEB_URL.replace(/\/+$/, '')}/settings/plugins?${outcome}`;
    const failed = (reason: string) => back(`github=error&reason=${encodeURIComponent(reason)}`);
    if (!this.provider.configured) return failed("GitHub isn't set up on this server.");
    const state = readSetupState(this.env.BETTER_AUTH_SECRET, query.state);
    if (!state) return failed('The install link expired. Start again from Otterflo.');
    if (state.userId !== actor.userId) return failed('Sign in as the person who started the install, then try again.');
    try {
      slug = (await this.access.requireAdmin(actor, state.workspaceId, 'connect GitHub')).workspace.slug;
    } catch {
      return failed('Only owners and admins can connect GitHub.');
    }
    const installationId = query.installation_id?.trim() ?? '';
    if (!/^[0-9A-Za-z_-]{1,64}$/.test(installationId)) return failed("GitHub didn't say which installation it made.");
    const claimed = await this.installations.findOneBy({ installationId });
    if (claimed && claimed.workspaceId !== state.workspaceId) return failed('That GitHub installation belongs to another workspace.');
    const existing = await this.installations.findOneBy({ workspaceId: state.workspaceId });
    if (existing && existing.installationId !== installationId) return failed('This workspace is connected to GitHub already.');
    try {
      // Proves the person can open the installation when the provider can (the direct App with its
      // OAuth client); without that, only an installation no other workspace has is taken (above).
      const info = await this.provider.confirmLink({ installationId, ...(query.code ? { code: query.code } : {}) });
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
      return back('github=connected');
    } catch (error) {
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
    await this.installations.delete({ workspaceId });
  }

  /** The repos the link can see, for the mount picker. */
  async repositories(actor: Actor, workspaceId: string, q?: string): Promise<GithubRepositoryDto[]> {
    await this.access.requireAdmin(actor, workspaceId, 'mount repos');
    this.requireConfigured();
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

  /** The workspace whose link is `installationId`, for webhooks. */
  async byInstallationId(installationId: string): Promise<GithubInstallation | null> {
    const found = await this.installations.findOneBy({ installationId });
    return found && found.provider === this.provider.id ? found : null;
  }

  /** 400 unless the workspace has a connected link; the link. */
  async requireConnected(workspaceId: string): Promise<GithubInstallation> {
    this.requireConfigured();
    const installation = await this.forWorkspace(workspaceId);
    if (!installation) throw invalid('This workspace is not connected to GitHub. An owner or admin installs the App first.');
    if (installation.suspendedAt) throw invalid('The GitHub App is suspended on this account. Unsuspend it on GitHub first.');
    return installation;
  }
}
