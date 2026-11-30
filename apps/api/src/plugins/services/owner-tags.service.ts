import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { legacyOwnerTag, newOwnerTag } from '../../cloud/lib/cloud-wire.js';
import { Keyring } from '../../encryption/lib/keyring.js';
import { storeLegacyOwnerTags } from '../../encryption/lib/reseal.js';

/**
 * Owner tags (contracts/plugins.md, "Mapping to the connect service"): what Otterflo Cloud knows a
 * person's accounts in a workspace by. Each is kept in `plugin_owner_tags`, so rotating
 * BETTER_AUTH_SECRET or the keyring never cuts a person off from the accounts they connected.
 *
 * A person who connected accounts or started a connect flow before the table keeps the tag they had
 * then (an HMAC under a key derived from BETTER_AUTH_SECRET): the API stores those when it starts,
 * and `cli.js keys reseal` does too. Everyone else gets a random one. Rotate BETTER_AUTH_SECRET only
 * after a start or a reseal on this release, so the old tags are stored first.
 */
@Injectable()
export class OwnerTagsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OwnerTagsService.name);
  private readonly legacyKey: Buffer;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    keyring: Keyring,
  ) {
    this.legacyKey = keyring.legacyKey('cloud-owner-tag');
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      const stored = await storeLegacyOwnerTags((sql, params) => this.db.query(sql, params), this.legacyKey);
      if (stored > 0) this.logger.log(`Stored ${stored} owner tags made before they were kept`);
    } catch (error) {
      this.logger.warn(`Owner tags not stored yet: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The owner tag for an account's owner: `workspace`, or the person's tag in that workspace (made on first use). */
  async tag(workspaceId: string, ownerKind: 'workspace' | 'person', userId: string | null): Promise<string> {
    if (ownerKind === 'workspace' || !userId) return 'workspace';
    const found: Array<{ tag: string }> = await this.db.query(`SELECT "tag" FROM "plugin_owner_tags" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    if (found[0]) return found[0].tag;
    // Someone with accounts or a flow from before the table: the tag they have at Otterflo Cloud.
    const before: Array<{ one: number }> = await this.db.query(
      `SELECT 1 AS "one" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "owner_kind" = 'person' AND "owner_user_id" = $2
       UNION ALL SELECT 1 FROM "plugin_connect_flows" WHERE "workspace_id" = $1 AND "owner_kind" = 'person' AND "user_id" = $2 LIMIT 1`,
      [workspaceId, userId],
    );
    const tag = before.length > 0 ? legacyOwnerTag(this.legacyKey, workspaceId, userId) : newOwnerTag();
    await this.db.query(
      `INSERT INTO "plugin_owner_tags" ("workspace_id", "user_id", "tag") VALUES ($1, $2, $3) ON CONFLICT ("workspace_id", "user_id") DO NOTHING`,
      [workspaceId, userId, tag],
    );
    const kept: Array<{ tag: string }> = await this.db.query(`SELECT "tag" FROM "plugin_owner_tags" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    return kept[0]!.tag;
  }
}
