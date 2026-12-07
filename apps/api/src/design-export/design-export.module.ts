import { Module } from '@nestjs/common';
import { DesignModule } from '../design/design.module.js';
import { DesignDataModule } from '../design-data/design-data.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { DesignExportController } from './controllers/design-export.controller.js';
import { DesignExportService } from './services/design-export.service.js';
import { RendererClient } from './services/renderer.client.js';
import { DesignScreenshotToolsService } from './services/design-screenshot-tools.service.js';

/**
 * Design screenshots and exports (contracts/design.md, "Screenshots and export"): the export
 * endpoint, design_screenshot, and the client of the renderer (apps/renderer).
 */
@Module({
  // DesignDataModule: exports draw live values as the caller sees them.
  imports: [DesignModule, DesignDataModule, TokensModule],
  controllers: [DesignExportController],
  providers: [DesignExportService, RendererClient, DesignScreenshotToolsService],
  // DesignScreenshotToolsService: the MCP server. RendererClient: documents' PDFs (contracts/documents.md).
  exports: [DesignScreenshotToolsService, RendererClient],
})
export class DesignExportModule {}
