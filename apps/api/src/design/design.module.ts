import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TokensModule } from '../tokens/tokens.module.js';
import { User } from '../users/entities/user.entity.js';
import { DesignsController } from './controllers/designs.controller.js';
import { DesignChangesConsumer } from './services/design-changes.consumer.js';
import { DesignEventsService } from './services/design-events.service.js';
import { DesignFilesService } from './services/design-files.service.js';
import { DesignIndexService } from './services/design-index.service.js';
import { DesignToolsService } from './services/design-tools.service.js';

/**
 * Designs (contracts/design.md): making one (REST), a design's activity stream, the MCP design
 * tools' context (DesignToolsService), a design's files for the other design modules
 * (DesignFilesService) and its events (DesignEventsService), and keeping each design's own files
 * current after every change, from the change feed too (DesignIndexService, DesignChangesConsumer).
 */
@Module({
  imports: [TokensModule, TypeOrmModule.forFeature([User])],
  controllers: [DesignsController],
  providers: [DesignFilesService, DesignEventsService, DesignToolsService, DesignIndexService, DesignChangesConsumer],
  exports: [DesignFilesService, DesignEventsService, DesignToolsService, DesignIndexService],
})
export class DesignModule {}
