import { Module } from '@nestjs/common';
import { SharingModule } from '../sharing/sharing.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { WorkspaceMapController } from './controllers/workspace-map.controller.js';
import { WorkspaceMapStorage } from './services/map-storage.service.js';
import { RepoFoldersService } from './services/repo-folders.service.js';
import { WorkspaceMapCache } from './services/workspace-map-cache.service.js';
import { WorkspaceMapChangesConsumer } from './services/workspace-map-changes.consumer.js';
import { WorkspaceMapToolsFactory } from './services/workspace-map-tools.js';
import { WorkspaceMapService } from './services/workspace-map.service.js';

/**
 * The workspace map (contracts/workspace-map.md): `GET /v1/workspaces/:id/map`, the map kept per
 * workspace in Redis and marked out of date by storage change events (consumer group
 * `api-workspace-map`), the MCP tools `workspace_map` and `describe_folder`
 * (WorkspaceMapToolsFactory, for the MCP server), and the inline map of a run's context
 * (WorkspaceMapService.forRun, for RunsService). It depends on neither runs nor MCP.
 */
@Module({
  imports: [SharingModule, TokensModule, WorkspacesModule],
  controllers: [WorkspaceMapController],
  providers: [WorkspaceMapStorage, WorkspaceMapCache, WorkspaceMapChangesConsumer, RepoFoldersService, WorkspaceMapService, WorkspaceMapToolsFactory],
  // RepoFoldersService: the mounted GitHub repositories, for the map's repo folders.
  exports: [WorkspaceMapService, WorkspaceMapToolsFactory, RepoFoldersService],
})
export class WorkspaceMapModule {}
