import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MemberMemorySettings } from './entities/member-memory-settings.entity.js';
import { MemoryDeclined } from './entities/memory-declined.entity.js';
import { MemoryExtraction } from './entities/memory-extraction.entity.js';
import { MemoryFact } from './entities/memory-fact.entity.js';
import { MemoryFile } from './entities/memory-file.entity.js';
import { MemoryNote } from './entities/memory-note.entity.js';
import { MemoryPending } from './entities/memory-pending.entity.js';
import { MemorySettings } from './entities/memory-settings.entity.js';
import { MemorySuggestion } from './entities/memory-suggestion.entity.js';
import { MemoryTombstone } from './entities/memory-tombstone.entity.js';
import { MemoryWatermark } from './entities/memory-watermark.entity.js';
import { RunMemories } from './entities/run-memories.entity.js';
import { TeamMemorySettings } from './entities/team-memory-settings.entity.js';
import { WorkspaceMemoryVersion } from './entities/workspace-memory.entity.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { MemoryLoadingService } from './services/memory-loading.service.js';
import { MemoryNotesController } from './controllers/memory-notes.controller.js';
import { MemoryController } from './controllers/memory.controller.js';
import { MemorySuggestionsService } from './services/memory-suggestions.service.js';
import { MemoryViewsService } from './services/memory-views.service.js';
import { MemoryService } from './services/memory.service.js';
import { RunsModule } from '../runs/runs.module.js';
import { SearchAnswersModule } from '../search-answers/search-answers.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { MemoryExtractionService } from './services/memory-extraction.service.js';
import { MemoryWindowsService } from './services/memory-windows.service.js';
import { SearchModule } from '../search/search.module.js';
import { MemoryToolsService } from './services/memory-tools.service.js';
import { MemoryAudienceService } from './services/memory-audience.service.js';
import { MemoryBackfillService } from './services/memory-backfill.service.js';
import { MemoryFilesService } from './services/memory-files.service.js';
import { MemoryIndexConsumer } from './services/memory-index.consumer.js';
import { MemoryIndexService } from './services/memory-index.service.js';
import { MemorySettingsService } from './services/memory-settings.service.js';
import { MemoryStorageService } from './services/memory-storage.service.js';
import { MemoryWriterService } from './services/memory-writer.service.js';

/**
 * Memory (contracts/memory.md): the MEMORY.md files' index, kept in step with storage's change
 * events; the workspace's own file; Otterflo's saves with the audience rule; settings.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      MemoryFile,
      MemoryFact,
      WorkspaceMemoryVersion,
      MemorySuggestion,
      MemoryTombstone,
      MemoryDeclined,
      MemoryPending,
      MemoryWatermark,
      MemoryExtraction,
      MemoryNote,
      MemorySettings,
      TeamMemorySettings,
      MemberMemorySettings,
      RunMemories,
    ]),
    WorkspacesModule,
    TokensModule,
    MyFilesModule,
    SecretsModule,
    // imports: rest (SharingModule, below, serves it too)
    SearchModule,
    // imports: tools
    SharingModule,
    // imports: loading
    // Extraction: run ends, task files, the fast model and the ledger (contracts/memory.md, "Extraction").
    RunsModule,
    TasksModule,
    SearchAnswersModule,
    SpendModule,
    // imports: extraction
  ],
  // controllers: rest
  controllers: [MemoryController, MemoryNotesController],
  providers: [
    MemoryStorageService,
    MemoryIndexService,
    MemoryIndexConsumer,
    MemoryBackfillService,
    MemoryFilesService,
    MemorySettingsService,
    MemoryAudienceService,
    MemoryWriterService,
    MemoryViewsService,
    MemorySuggestionsService,
    MemoryService,
    // providers: rest
    MemoryToolsService,
    // providers: tools
    MemoryLoadingService,
    // providers: loading
    MemoryWindowsService,
    MemoryExtractionService,
    // providers: extraction
  ],
  exports: [
    MemoryIndexService,
    MemoryFilesService,
    MemorySettingsService,
    MemoryWriterService,
    MemoryAudienceService,
    MemoryViewsService,
    // exports: rest
    MemoryToolsService,
    // exports: tools
    MemoryLoadingService,
    // exports: loading
    MemoryExtractionService,
    // exports: extraction
  ],
})
export class MemoryModule {}
