import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { AppError, forbidden, invalid, rateLimited } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { CloudService } from './cloud.service.js';

/** A download needs a sign-in this recent (contracts/cloud-services.md, "Encryption on the server"). */
export const FRESH_SIGN_IN_MS = 10 * 60_000;
/** Downloads a server admin may make an hour. */
const EXPORTS_PER_HOUR = 5;

export interface StorageKeyView {
  encryption: 'on' | 'off';
  /** Newest first. Never key material. */
  versions: Array<{ version: number; madeAt: string; current: boolean }>;
  /** The last word that a copy was kept outside the server, and for which version. */
  kept: { by: { userId: string | null; name: string }; at: string; version: number | null } | null;
  lastExport: { by: { userId: string | null; name: string }; at: string } | null;
  /** Settings' banner: encryption is on and nobody said they kept the current version. */
  needsBackup: boolean;
}

/**
 * The storage key in Settings › Otterflo Cloud (W135a, W135b; contracts/object-storage.md, "For
 * Settings › Otterflo Cloud"): its versions, and its file for a backup. Server admins only; a
 * download needs a sign-in within the last 10 minutes, is recorded, and is rate limited. The key
 * passes through this process only on its way to the admin's browser: it is never stored, logged,
 * or put in an error here.
 */
@Injectable()
export class StorageKeyService {
  private readonly logger = new Logger(StorageKeyService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly storage: StorageInternalClient,
    private readonly redis: RedisService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  private async admin(actor: Actor, what: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden(`${what} needs a server admin signed in, in a browser: not an API key.`);
    if (!(await this.cloud.isServerAdmin(actor))) throw forbidden(`Only server admins can ${what.toLowerCase()}.`);
  }

  async view(actor: Actor): Promise<StorageKeyView> {
    await this.admin(actor, 'See the storage key');
    const key = await this.storage.storageKey();
    const rows: Array<{ kind: 'exported' | 'kept'; user_id: string | null; user_name: string; key_version: number | null; created_at: Date }> = await this.db.query(
      `SELECT DISTINCT ON ("kind") "kind", "user_id", "user_name", "key_version", "created_at" FROM "storage_key_events" ORDER BY "kind", "created_at" DESC`,
    );
    const kept = rows.find((row) => row.kind === 'kept');
    const exported = rows.find((row) => row.kind === 'exported');
    const current = key.versions.find((version) => version.current)?.version ?? null;
    return {
      encryption: key.encryption,
      versions: key.versions,
      kept: kept ? { by: { userId: kept.user_id, name: kept.user_name }, at: new Date(kept.created_at).toISOString(), version: kept.key_version } : null,
      lastExport: exported ? { by: { userId: exported.user_id, name: exported.user_name }, at: new Date(exported.created_at).toISOString() } : null,
      needsBackup: key.encryption === 'on' && (!kept || kept.key_version !== current),
    };
  }

  /** The key file, for a server admin signed in within the last 10 minutes; each download is recorded. */
  async export(req: Request, actor: Actor): Promise<{ text: string; version: number | null }> {
    // Hosted Otterflo's key is the operator's, kept in its secret store: never downloaded through the API.
    if (this.cloud.mode === 'hosted') throw forbidden("Hosted Otterflo's storage key isn't downloaded here: its operator keeps it.");
    await this.admin(actor, 'Download the storage key');
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) }).catch(() => null);
    const signedInAt = session ? new Date((session.session as { createdAt: Date | string }).createdAt).getTime() : 0;
    if (!session || session.user.id !== actor.userId || Date.now() - signedInAt > FRESH_SIGN_IN_MS) {
      throw new AppError('forbidden', 'Sign in again to download the storage key: it is given only within 10 minutes of signing in.', 403, { reason: 'reauthenticate' });
    }
    const bucket = `otterflo:storage-key:exports:${actor.userId}:${Math.floor(Date.now() / 3_600_000)}`;
    const count = await this.redis.client
      .multi()
      .incr(bucket)
      .expire(bucket, 3_700)
      .exec()
      .then((replies) => Number(replies?.[0]?.[1] ?? 0))
      .catch(() => EXPORTS_PER_HOUR + 1);
    if (count > EXPORTS_PER_HOUR) throw rateLimited('That is a lot of storage key downloads. Try again in an hour.');
    const versions = await this.storage.storageKey();
    if (versions.encryption !== 'on') throw invalid('Encryption is off on this server: there is no storage key to download.');
    const version = versions.versions.find((one) => one.current)?.version ?? null;
    const text = await this.storage.exportStorageKey();
    await this.db.query(`INSERT INTO "storage_key_events" ("kind", "user_id", "user_name", "key_version") VALUES ('exported', $1, $2, $3)`, [actor.userId, displayName(actor), version]);
    this.logger.log(`The storage key (version ${version ?? 'unknown'}) was downloaded by ${displayName(actor)}`);
    return { text, version };
  }

  /** The admin says they kept a copy of this version outside the server: the backup banner ends. */
  async kept(actor: Actor, version: unknown): Promise<StorageKeyView> {
    await this.admin(actor, 'Confirm the storage key backup');
    const key = await this.storage.storageKey();
    if (key.encryption !== 'on') throw invalid('Encryption is off on this server: there is no storage key.');
    if (typeof version !== 'number' || !key.versions.some((one) => one.version === version)) throw invalid('Name a version of the storage key.', { field: 'version' });
    await this.db.query(`INSERT INTO "storage_key_events" ("kind", "user_id", "user_name", "key_version") VALUES ('kept', $1, $2, $3)`, [actor.userId, displayName(actor), version]);
    return this.view(actor);
  }
}
