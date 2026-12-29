import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SourcesController } from './controllers/sources.controller.js';
import { WorkspaceSourcesController } from './controllers/workspace-sources.controller.js';
import { SourceColumnNoticeDone } from './entities/source-column-notice-done.entity.js';
import { SourceColumnNotice } from './entities/source-column-notice.entity.js';
import { Source } from './entities/source.entity.js';
import { SourceAboutsService } from './services/source-abouts.service.js';
import { SourceNoticesService } from './services/source-notices.service.js';
import { SourceRulesService } from './services/source-rules.service.js';
import { SourceRunnerService } from './services/source-runner.service.js';
import { SourceToolsService } from './services/source-tools.service.js';
import { SourcesService } from './services/sources.service.js';

/**
 * Data sources (contracts/data-sources.md): read-only databases mounted in a team folder, with
 * column rules per audience. Queries run in a runner, which the API reaches only through Redis.
 */
@Module({
  // RunnersModule: a source a remote runner serves goes to that runner's channel (contracts/remote-runners.md).
  imports: [TypeOrmModule.forFeature([Source, SourceColumnNotice, SourceColumnNoticeDone]), WorkspacesModule, SharingModule, RunnersModule, AboutKindsModule],
  controllers: [WorkspaceSourcesController, SourcesController],
  // SourceAboutsService: messages about a data source or a table of one (contracts/product-api.md, "What a message is about").
  providers: [SourcesService, SourceRunnerService, SourceToolsService, SourceRulesService, SourceNoticesService, SourceAboutsService],
  // SourcesService: onboarding connects a database through it (contracts/onboarding.md, "Tools").
  // SourceNoticesService: the Inbox's `new_columns` items (contracts/data-sources.md, "New columns").
  exports: [SourceToolsService, SourcesService, SourceNoticesService],
})
export class SourcesModule {}
