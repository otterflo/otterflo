import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { type CloudEvent, CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../lib/github-provider.js';
import { GithubWebhooksService } from './github-webhooks.service.js';

type Json = Record<string, unknown>;

/**
 * GitHub's webhooks through Otterflo Cloud (contracts/cloud-services.md, "GitHub", seam (c)): the
 * cloud checks GitHub's signature, routes each delivery to its instance and queues it as
 * `github.delivery`; the events reader hands it here, and it is handled as `POST
 * /v1/github/webhooks` handles one after its signature check. A payload over 256 KB comes as
 * `payloadUrl`, read with the link's key. Only a provider that goes through the cloud takes them:
 * the direct provider's own App has its own webhook URL.
 */
@Injectable()
export class GithubCloudEventsService implements OnModuleInit {
  private readonly logger = new Logger(GithubCloudEventsService.name);

  constructor(
    private readonly events: CloudEventsService,
    private readonly cloud: CloudService,
    private readonly webhooks: GithubWebhooksService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
  ) {}

  onModuleInit(): void {
    this.events.on('github.delivery', (event) => this.delivery(event));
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
