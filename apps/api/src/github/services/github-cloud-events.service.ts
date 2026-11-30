import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type CloudEvent, CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { GithubInstallation } from '../entities/github-installation.entity.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../lib/github-provider.js';
import { CloudGithubProvider } from './cloud-github.provider.js';
import { GithubWebhooksService } from './github-webhooks.service.js';

type Json = Record<string, unknown>;

/**
 * GitHub's webhooks through Otterflo Cloud (contracts/cloud-services.md, "GitHub", seam (c)): the
 * cloud checks GitHub's signature, routes each delivery to its instance and queues it as
 * `github.delivery`; the events reader hands it here, and it is handled as `POST
 * /v1/github/webhooks` handles one after its signature check. A payload over 256 KB comes as
 * `payloadUrl`, read with the link's key. Only a provider that goes through the cloud takes them:
 * the direct provider's own App has its own webhook URL.
 *
 * Under the `cloud` provider it also keeps the workspaces' links current: the floor re-reads the
 * installations bound to this server (`GET /v1/github/installations`), and a link that ends (an
 * unlink, a revoke) forgets them; their mounts stay, `disconnected` (contracts/cloud-services.md,
 * "What unlinking does").
 */
@Injectable()
export class GithubCloudEventsService implements OnModuleInit {
  private readonly logger = new Logger(GithubCloudEventsService.name);

  constructor(
    private readonly events: CloudEventsService,
    private readonly cloud: CloudService,
    private readonly webhooks: GithubWebhooksService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectRepository(GithubInstallation) private readonly installations: Repository<GithubInstallation>,
  ) {}

  onModuleInit(): void {
    this.events.on('github.delivery', (event) => this.delivery(event));
    if (this.provider instanceof CloudGithubProvider) {
      const cloudProvider = this.provider;
      this.events.onFloor(() => this.sync(cloudProvider));
      this.cloud.onRevoked(() => this.forgetAll());
    }
  }

  /**
   * The floor (contracts/cloud-services.md, "The floor"): the installations the cloud has bound to
   * this server's workspaces. A link the cloud no longer has is forgotten; the others take the
   * account's name and whether they are suspended.
   */
  async sync(provider: CloudGithubProvider): Promise<void> {
    if (!(await provider.isConfigured())) return;
    const bound = await provider.installations();
    const rows = await this.installations.find({ where: { provider: 'cloud' } });
    for (const row of rows) {
      const found = bound.find((installation) => installation.installationId === row.installationId && installation.workspaceId === row.workspaceId);
      if (!found) {
        this.logger.log(`GitHub installation ${row.installationId} is no longer bound to this workspace at Otterflo Cloud: forgotten.`);
        await this.installations.delete({ id: row.id });
        continue;
      }
      const suspended = found.suspended;
      if (row.accountLogin !== found.account.login || !!row.suspendedAt !== suspended || row.repositorySelection !== found.repositorySelection) {
        await this.installations.update(
          { id: row.id },
          { accountLogin: found.account.login, accountType: found.account.type, repositorySelection: found.repositorySelection, suspendedAt: suspended ? (row.suspendedAt ?? new Date()) : null },
        );
      }
    }
  }

  /** The server's link to Otterflo Cloud ended: the links made through it go. */
  private async forgetAll(): Promise<void> {
    const result = await this.installations.delete({ provider: 'cloud' });
    if (result.affected) this.logger.log(`Forgot ${result.affected} GitHub link(s) made through Otterflo Cloud.`);
  }

  private async delivery(event: CloudEvent): Promise<void> {
    if (this.provider.id === 'direct') {
      this.logger.warn(`A GitHub delivery came through Otterflo Cloud, but this server uses its own GitHub App: ignored (${String(event.data.deliveryId)}).`);
      return;
    }
    const data = event.data as { deliveryId?: unknown; event?: unknown; payload?: unknown; payloadUrl?: unknown };
    if (typeof data.deliveryId !== 'string' || typeof data.event !== 'string') return;
    let payload = data.payload as Json | undefined;
    if (!payload && typeof data.payloadUrl === 'string') {
      payload = (await this.cloud.client.request<Json>({ method: 'GET', path: data.payloadUrl })).body;
    }
    if (!payload || typeof payload !== 'object') return;
    await this.webhooks.handle({ deliveryId: data.deliveryId, event: data.event, payload });
  }
}
