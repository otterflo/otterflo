import { Injectable } from '@nestjs/common';
import { conflict, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ownerTag } from '../../cloud/lib/cloud-wire.js';
import { CloudService, type ServiceBlock } from '../../cloud/services/cloud.service.js';
import type { ConnectClient } from '../lib/connect-client.js';
import { FakeConnect, type FakeConnectSeed } from '../lib/fake-connect-client.js';
import { HttpConnectClient } from '../lib/live-connect-client.js';

/** Why accounts through the connect service can't be used here, in plain words. */
export const BLOCK_MESSAGES: Record<ServiceBlock, string> = {
  off: 'This server connects no app accounts through Otterflo Cloud.',
  not_linked: 'Link this server to Otterflo Cloud first: a server admin can, in Settings › Otterflo Cloud.',
  service_off: 'Plugins are off in Settings › Otterflo Cloud. A server admin can turn them on.',
  plan_limit: "This server's plan has used its plugin calls for the month. A server admin can change the plan on app.otterflo.com.",
  cloud_unreachable: "Otterflo Cloud can't be reached right now. Try again in a minute.",
};

/**
 * Otterflo's link to the connect service (contracts/plugins.md, "The connect client"): the client
 * (over the server's Otterflo Cloud link, or the fake cloud with `OTTERFLO_CLOUD=fake`), whether
 * accounts through it can be used now, and each account's owner tag. The key stays in the cloud
 * module; nothing here sees it.
 */
@Injectable()
export class ConnectService {
  readonly client: ConnectClient;
  /** The fake connect service, when `OTTERFLO_CLOUD=fake`: tests read and drive it. */
  readonly fake: FakeConnect | null;

  constructor(
    private readonly cloud: CloudService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.client = new HttpConnectClient(cloud.client, () => cloud.instanceId());
    if (cloud.fake) {
      this.fake = new FakeConnect(cloud.fake, `${env.API_PUBLIC_URL}/v1/plugins/cloud/fake/consent`, env.OTTERFLO_CLOUD_URL, (cloud.seed().connect ?? {}) as FakeConnectSeed);
      this.fake.attach();
    } else {
      this.fake = null;
    }
  }

  get mode(): 'hosted' | 'self_hosted' | 'off' {
    return this.cloud.mode;
  }

  /** Why the connect service can't be used now, or null when it can. */
  block(): Promise<ServiceBlock | null> {
    return this.cloud.block('plugins');
  }

  /** The client, or 409 (503 when the cloud is out of reach) saying why there is none. */
  async require(): Promise<ConnectClient> {
    const block = await this.block();
    if (block === 'cloud_unreachable') throw unavailable(BLOCK_MESSAGES.cloud_unreachable);
    if (block) throw conflict(BLOCK_MESSAGES[block], { reason: block });
    return this.client;
  }

  /** An account's owner tag at the connect service: `workspace`, or `person:<opaque>` (no names, no emails). */
  ownerTag(workspaceId: string, ownerKind: 'workspace' | 'person', userId: string | null): string {
    return ownerTag(this.env.BETTER_AUTH_SECRET, workspaceId, ownerKind === 'workspace' || !userId ? { kind: 'workspace' } : { kind: 'person', userId });
  }
}
