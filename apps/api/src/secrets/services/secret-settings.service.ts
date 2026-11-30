import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden } from '../../common/lib/errors.js';
import { RemoteEventMasks } from '../../runs/services/remote-event-masks.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { SecretSettingsDto, UpdateSecretSettingsDto } from '../dto/secrets.dto.js';
import { maskSecrets } from '../lib/server-secrets.js';
import { SecretRunsService } from './secret-runs.service.js';

/**
 * `secretsOnServers` (contracts/run-locations.md, "Secrets on a server"): owners choose whether a
 * server's runs get the workspace's secrets, since whoever controls a server's host can read them.
 * Also sets the second masking of servers' events, with the values each run got.
 */
@Injectable()
export class SecretSettingsService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly runs: SecretRunsService,
    private readonly masks: RemoteEventMasks,
  ) {}

  onModuleInit(): void {
    this.masks.set(async (runId) => {
      const values = await this.runs.sentTo(runId);
      return values.length ? (data) => maskSecrets(data, values) : null;
    });
  }

  async get(actor: Actor, workspaceId: string): Promise<SecretSettingsDto> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    return { secretsOnServers: (await this.runs.serverSetting(workspace.id)).setting };
  }

  async update(actor: Actor, workspaceId: string, input: UpdateSecretSettingsDto): Promise<SecretSettingsDto> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    if (actor.apiKey || actor.run) throw forbidden("Where secrets go is changed signed in, by an owner.");
    if (!String(role).includes('owner')) throw forbidden('Only owners choose where secrets go.');
    if (input.secretsOnServers !== undefined) {
      await this.db.query(
        `INSERT INTO "workspace_secret_settings" ("workspace_id", "secrets_on_servers", "updated_by", "updated_at") VALUES ($1, $2, $3, now())
         ON CONFLICT ("workspace_id") DO UPDATE SET "secrets_on_servers" = EXCLUDED."secrets_on_servers", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`,
        [workspace.id, input.secretsOnServers, actor.userId],
      );
    }
    return { secretsOnServers: (await this.runs.serverSetting(workspace.id)).setting };
  }
}
