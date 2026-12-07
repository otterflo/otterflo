import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FilesHomeController } from './controllers/files-home.controller.js';
import { FilesHomeVisit } from './entities/files-home-visit.entity.js';
import { FilesHomeService } from './services/files-home.service.js';

/**
 * Files Home (contracts/product-api.md, "Files Home"): Jump back in and Since you were here, read
 * from the activity log, runs, file reviews and comments as each person may see them, and their
 * visits.
 */
@Module({
  imports: [TypeOrmModule.forFeature([FilesHomeVisit]), WorkspacesModule, TokensModule],
  controllers: [FilesHomeController],
  providers: [FilesHomeService],
})
export class FilesHomeModule {}
