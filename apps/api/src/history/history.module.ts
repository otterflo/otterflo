import { Module } from '@nestjs/common';
import { FilesHomeModule } from '../files-home/files-home.module.js';
import { RoutinesModule } from '../routines/routines.module.js';
import { RoutineFoldersService } from '../routines/services/routine-folders.service.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { HistoryController } from './controllers/history.controller.js';
import { FileChangesService } from './services/file-changes.service.js';
import { HistoryRunsService } from './services/history-runs.service.js';
import { HistoryService } from './services/history.service.js';
import { RepoTurnsService } from './services/repo-turns.service.js';
import { RoutineChangesService } from './services/routine-changes.service.js';

/**
 * History (contracts/product-api.md, "History"): what changed in files, repos and routines, as each
 * person may know of it now. It reads what other modules write and writes nothing itself. What a
 * person can open comes from FilesHomeModule, where that rule is written. RoutineFoldersService (who
 * reads which team folder) keeps no state, so it is provided here rather than through the routines module.
 */
@Module({
  imports: [FilesHomeModule, RoutinesModule, WorkspacesModule],
  controllers: [HistoryController],
  providers: [HistoryService, FileChangesService, RepoTurnsService, RoutineChangesService, HistoryRunsService, RoutineFoldersService],
})
export class HistoryModule {}
