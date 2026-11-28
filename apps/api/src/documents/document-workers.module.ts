import { Module } from '@nestjs/common';
import { DocumentWorkers } from './services/document-workers.service.js';

/**
 * The document workers (contracts/documents.md, "Limits"), with no module dependencies, so search
 * can read documents' text for its index without the tools' modules. DocumentsModule
 * (documents.module.ts) builds the MCP tools on it.
 */
@Module({
  providers: [DocumentWorkers],
  exports: [DocumentWorkers],
})
export class DocumentWorkersModule {}
