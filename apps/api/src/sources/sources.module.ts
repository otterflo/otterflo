import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharingModule } from '../sharing/sharing.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SourcesController } from './controllers/sources.controller.js';
import { WorkspaceSourcesController } from './controllers/workspace-sources.controller.js';
import { Source } from './entities/source.entity.js';
import { SourceRunnerService } from './services/source-runner.service.js';
import { SourceToolsService } from './services/source-tools.service.js';
import { SourcesService } from './services/sources.service.js';

/**
 * Data sources (contracts/data-sources.md): read-only databases mounted in a team folder, with
 * column rules per audience. Queries run in a runner, which the API reaches only through Redis.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Source]), WorkspacesModule, SharingModule],
  controllers: [WorkspaceSourcesController, SourcesController],
  providers: [SourcesService, SourceRunnerService, SourceToolsService],
  exports: [SourceToolsService],
})
export class SourcesModule {}
