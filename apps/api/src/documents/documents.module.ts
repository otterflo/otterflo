import { Module } from '@nestjs/common';
import { DesignExportModule } from '../design-export/design-export.module.js';
import { DocumentWorkersModule } from './document-workers.module.js';
import { DocumentToolsService } from './services/document-tools.service.js';

/**
 * Office files and PDFs (contracts/documents.md): the MCP tools `read_document` and
 * `convert_document` (DocumentToolsService, for the MCP server), on the document workers, with
 * PDFs printed by the design renderer (DesignExportModule's client).
 */
@Module({
  imports: [DocumentWorkersModule, DesignExportModule],
  providers: [DocumentToolsService],
  exports: [DocumentToolsService],
})
export class DocumentsModule {}
