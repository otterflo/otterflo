import type { WriteGuard } from '../../mcp/lib/workspace-files.js';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import type { WorkspaceLinksSource } from '../../common/lib/app-links.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { linkedTasks } from '../../design-links/lib/linked-tasks.js';
import { DesignFiles } from '../lib/design-files.js';
import type { DesignToolContext } from '../lib/design-toolset.js';
import { DesignEventsService } from './design-events.service.js';
import { DesignIndexService } from './design-index.service.js';

/** Who the design tools act for, and how they reach the workspace's files in this MCP request. */
export interface DesignToolsOptions {
  actor: Actor;
  agent: ActingAgent;
  workspaceId: string;
  /** The person's storage session: a task run's reaches its team's folder only, like its file tools. */
  storage: () => Promise<StorageSession>;
  /** The folder a run is kept to (onboarding's company knowledge run), or null. */
  writeScope?: () => Promise<string | null>;
  /** A helper's scope and a lead's held paths (contracts/agent-swarms.md, "Scope"). */
  writeGuard?: () => Promise<WriteGuard | null>;
  /** Designs' pages in the app, for `url` in the tools' answers. */
  links?: WorkspaceLinksSource;
}

/** The MCP design tools' context (src/design/lib/design-tools.ts), as the run's person (or the key's owner) and the agent. */
@Injectable()
export class DesignToolsService {
  constructor(
    private readonly events: DesignEventsService,
    private readonly index: DesignIndexService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  for(options: DesignToolsOptions): () => Promise<DesignToolContext> {
    let context: Promise<DesignToolContext> | null = null;
    return () =>
      (context ??= (async () => ({
        files: new DesignFiles(await options.storage()),
        workspaceId: options.workspaceId,
        agent: { id: options.agent.id, name: options.agent.name },
        person: { id: options.actor.userId, name: displayName(options.actor) },
        runId: options.actor.run?.id ?? null,
        writeScope: (await options.writeScope?.()) ?? null,
        writeGuard: (await options.writeGuard?.()) ?? null,
        ...(options.links ? { links: options.links } : {}),
        publish: (designNodeId, event) => {
          // A change the design tools made: index.html and the artboard files' names follow (contracts/design.md, "Marked by design.json").
          if (event.type === 'design.changed') this.index.schedule(options.workspaceId, designNodeId, options.actor.userId);
          return this.events.publish(options.workspaceId, designNodeId, event);
        },
        linkedTasks: async (designNodeId, designPath) =>
          (await linkedTasks((sql, params) => this.dataSource.query(sql, params), options.workspaceId, options.actor.userId, designNodeId, designPath)).map(
            (row) => ({ id: row.task_id, title: row.title, status: row.status }),
          ),
        sourceName: async (sourceId) => {
          if (!/^[0-9a-f-]{36}$/i.test(sourceId)) return null;
          const rows: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "sources" WHERE "id" = $1 AND "workspace_id" = $2`, [
            sourceId,
            options.workspaceId,
          ]);
          return rows[0]?.name ?? null;
        },
      }))());
  }
}
