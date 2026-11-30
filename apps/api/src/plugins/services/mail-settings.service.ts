import { Resolver } from 'node:dns/promises';
import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { invalid, rateLimited } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { lookUpMailSettings, mailDomain, type MailDiscovery, type MailResolver } from '../lib/mail/lookup.js';
import { ConnectService } from './connect.service.js';

/** A lookup's answer for the IMAP form: the connect service's, or this server's own (`from`). */
export interface MailSettingsView extends MailDiscovery {
  email: string;
  from: 'cloud' | 'server';
}

/** Lookups a person may run in a minute: each reads DNS, or asks Otterflo Cloud. */
const LOOKUPS_PER_MINUTE = 30;

/** DNS for the server's own lookup: one try, 3 seconds a question. */
function dnsResolver(): MailResolver {
  const resolver = new Resolver({ timeout: 3_000, tries: 1 });
  return {
    srv: (name) => resolver.resolveSrv(name),
    mx: (name) => resolver.resolveMx(name),
    exists: async (name) => {
      const [v4, v6] = await Promise.allSettled([resolver.resolve4(name), resolver.resolve6(name)]);
      return (v4.status === 'fulfilled' && v4.value.length > 0) || (v6.status === 'fulfilled' && v6.value.length > 0);
    },
  };
}

/**
 * The IMAP form's settings lookup (contracts/plugins.md, "The settings lookup"): through the
 * connect service's `POST /v1/mail-discovery` (Thunderbird's ISPDB, bundled) while the server is
 * linked with plugins on, else, or when the cloud can't answer, the server's own (a short list of
 * providers, then the domain's DNS). Never a connection to a mail server: Test does that.
 */
@Injectable()
export class MailSettingsService {
  private readonly logger = new Logger(MailSettingsService.name);
  /** The tests swap DNS for a table. */
  resolver: MailResolver = dnsResolver();

  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly connect: ConnectService,
    private readonly redis: RedisService,
  ) {}

  async lookUp(actor: Actor, workspaceId: string, email: unknown): Promise<MailSettingsView> {
    await this.access.membership(actor, workspaceId);
    const address = typeof email === 'string' ? email.trim() : '';
    if (!mailDomain(address)) throw invalid('Type the mailbox’s email address, such as sales@acme.example.', { field: 'email' });
    await this.limit(actor.userId);
    const block = await this.connect.block().catch(() => 'cloud_unreachable' as const);
    if (block === null) {
      try {
        return { email: address, from: 'cloud', ...(await this.connect.client.mailDiscovery(workspaceId, address)) };
      } catch (error) {
        if (error instanceof CloudError && error.status === 429) throw rateLimited(error.message);
        // The cloud couldn't answer (down, plugins turned off since, its lookup unavailable): this server's own.
        this.logger.warn(`Otterflo Cloud's mail lookup failed, so this server looked it up: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { email: address, from: 'server', ...(await lookUpMailSettings(address, this.resolver, await this.connectable(workspaceId, block))) };
  }

  /** The providers whose own sign-in works here now, for "Connect Gmail instead". */
  private async connectable(workspaceId: string, block: string | null): Promise<Set<string>> {
    if (block !== null) return new Set();
    const providers = await this.connect.client.providers(workspaceId).catch(() => []);
    return new Set(providers.filter((provider) => provider.available && provider.authMethods.includes('oauth2')).map((provider) => provider.id));
  }

  private async limit(userId: string): Promise<void> {
    const key = `otterflo:plugins:mail-lookups:${userId}:${Math.floor(Date.now() / 60_000)}`;
    const count = await this.redis.client
      .multi()
      .incr(key)
      .expire(key, 90)
      .exec()
      .then((replies) => Number(replies?.[0]?.[1] ?? 0))
      .catch(() => 0);
    if (count > LOOKUPS_PER_MINUTE) throw rateLimited('That is a lot of lookups. Wait a minute, then type the settings or try again.');
  }
}
