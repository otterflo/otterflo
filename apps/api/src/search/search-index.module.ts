import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SearchDocument } from './entities/search-document.entity.js';
import { SearchState } from './entities/search-state.entity.js';
import { SearchIndexService } from './services/search-index.service.js';

/**
 * The search index's writer (contracts/search.md), with no module dependencies, so chats and
 * tasks can import it for their hooks (one call per write) without a cycle. SearchModule
 * (search.module.ts) builds the rest on it.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SearchDocument, SearchState])],
  providers: [SearchIndexService],
  exports: [SearchIndexService],
})
export class SearchIndexModule {}
