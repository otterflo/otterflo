import { Module } from '@nestjs/common';
import { TokensModule } from '../tokens/tokens.module.js';
import { DesignsController } from './controllers/designs.controller.js';
import { DesignEventsService } from './services/design-events.service.js';
import { DesignFilesService } from './services/design-files.service.js';
import { DesignToolsService } from './services/design-tools.service.js';

/**
 * Designs (contracts/design.md): making one (REST), a design's activity stream, the MCP design
 * tools' context (DesignToolsService), and a design's files for the other design modules
 * (DesignFilesService) and its events (DesignEventsService).
 */
@Module({
  imports: [TokensModule],
  controllers: [DesignsController],
  providers: [DesignFilesService, DesignEventsService, DesignToolsService],
  exports: [DesignFilesService, DesignEventsService, DesignToolsService],
})
export class DesignModule {}
