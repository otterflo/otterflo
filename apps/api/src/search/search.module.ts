import { Module } from '@nestjs/common';
import { DocumentWorkersModule } from '../documents/document-workers.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SearchController } from './controllers/search.controller.js';
import { SearchBackfillService } from './services/search-backfill.service.js';
import { SearchFilesConsumer } from './services/search-files.consumer.js';
import { SearchFilesService } from './services/search-files.service.js';
import { SearchGrepService } from './services/search-grep.service.js';
import { SearchQueryService } from './services/search-query.service.js';
import { SearchStorageService } from './services/search-storage.service.js';
import { SearchToolsFactory } from './services/search-tools.js';
import { SearchService } from './services/search.service.js';
import { SearchIndexModule } from './search-index.module.js';

/**
 * Search (contracts/search.md): `GET /v1/workspaces/:id/search`, the index kept current from
 * storage change events (consumer group `api-search`) and backfilled when the API starts, and
 * the MCP tools `search` and `grep_files` (SearchToolsFactory, for the MCP server).
 */
@Module({
  // DocumentWorkersModule: the text of PDFs and Office files (contracts/documents.md, "Search").
  imports: [SearchIndexModule, SharingModule, RunsModule, TokensModule, WorkspacesModule, DocumentWorkersModule],
  controllers: [SearchController],
  providers: [
    SearchStorageService,
    SearchFilesService,
    SearchFilesConsumer,
    SearchQueryService,
    SearchBackfillService,
    SearchService,
    SearchGrepService,
    SearchToolsFactory,
  ],
  // SearchQueryService: what search answers read (contracts/search.md, "Answers").
  // SearchFilesService: folders' moves are applied once more after an update (SecondLookService).
  exports: [SearchToolsFactory, SearchBackfillService, SearchQueryService, SearchFilesService],
})
export class SearchModule {}
