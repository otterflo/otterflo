import { Module } from '@nestjs/common';
import { DesignModule } from '../design/design.module.js';
import { SourcesModule } from '../sources/sources.module.js';
import { DesignDataController } from './controllers/design-data.controller.js';
import { BindingCacheService } from './services/binding-cache.service.js';
import { DesignDataToolsService } from './services/design-data-tools.service.js';
import { DesignDataService } from './services/design-data.service.js';

/**
 * Live data in designs (contracts/design.md, "Live data"): the data endpoint, its cache, and the
 * MCP tools design_bind_data and design_unbind. Queries run through the data sources' own path
 * (SourcesModule), as the caller.
 */
@Module({
  imports: [SourcesModule, DesignModule],
  controllers: [DesignDataController],
  providers: [DesignDataService, BindingCacheService, DesignDataToolsService],
  // DesignDataService: exports draw live values as the caller sees them. DesignDataToolsService: the MCP server.
  exports: [DesignDataService, DesignDataToolsService],
})
export class DesignDataModule {}
