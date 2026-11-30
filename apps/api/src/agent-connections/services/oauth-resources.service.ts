import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { mcpResource } from '../lib/mcp-resources.js';

/**
 * The resource rows (contracts/agents-anywhere.md, "A resource per workspace"): `/mcp`, and one for every workspace:
 * a new workspace gets its own as it is made (Better Auth's `afterCreateOrganization`); this adds
 * any that are missing at start, for workspaces made before, or under another `API_PUBLIC_URL`.
 * Rows of an old address stay unused; nothing asks for them.
 */
@Injectable()
export class OAuthResourcesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OAuthResourcesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const added = await this.addMissing();
      if (added) this.logger.log(`Added the MCP address of ${added} workspaces.`);
    } catch (error) {
      // The next start tries again; until then those workspaces' agents sign in through /mcp.
      this.logger.warn(`Could not add the workspaces' MCP addresses: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Inserts the missing rows, once each; how many it added. */
  async addMissing(): Promise<number> {
    const rows: unknown[] = await this.dataSource.query(
      `INSERT INTO "oauth_resources" ("identifier", "name", "dpop_bound_access_tokens_required", "disabled", "policy_version", "created_at", "updated_at")
       SELECT $1::text, 'Otterflo MCP', false, false, 1, now(), now()
       UNION ALL
       SELECT $1 || '/w/' || lower(w."id"::text), 'Otterflo MCP for workspace ' || lower(w."id"::text), false, false, 1, now(), now()
       FROM "workspaces" w
       ON CONFLICT ("identifier") DO NOTHING
       RETURNING 1`,
      [mcpResource(this.env.API_PUBLIC_URL)],
    );
    return Array.isArray(rows[0]) && typeof rows[1] === 'number' ? (rows[1] as number) : rows.length;
  }
}
