import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RoutineFoldersService } from '../routines/services/routine-folders.service.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FilesHomeController } from './controllers/files-home.controller.js';
import { FilesHomeVisit } from './entities/files-home-visit.entity.js';
import { FilesHomeService } from './services/files-home.service.js';
import { RepoChangesService } from './services/repo-changes.service.js';
import { VisibleFilesService } from './services/visible-files.service.js';

/**
 * Files Home (contracts/product-api.md, "Files Home"): Jump back in and Since you were here, read
 * from the activity log, runs, file reviews and comments as each person may see them, and their
 * visits. RepoChangesService: the repos with new work, for clients that ask for them.
 * VisibleFilesService: what a person can open now. History reads both. RoutineFoldersService (who
 * can read a routine's folder) is a provider of its own here: RoutinesModule brings far more.
 */
@Module({
  imports: [TypeOrmModule.forFeature([FilesHomeVisit]), WorkspacesModule, TokensModule],
  controllers: [FilesHomeController],
  providers: [FilesHomeService, RepoChangesService, VisibleFilesService, RoutineFoldersService],
  exports: [VisibleFilesService, RepoChangesService],
})
export class FilesHomeModule {}
