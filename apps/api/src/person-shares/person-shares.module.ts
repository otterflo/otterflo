import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PersonSharesController } from './controllers/person-shares.controller.js';
import { PersonShare } from './entities/person-share.entity.js';
import { PersonSharesService } from './services/person-shares.service.js';

/**
 * Sharing a private item with people (contracts/person-shares.md): shares of items in their
 * owners' My files, and Shared with you. Storage tokens name the items (TokensModule's
 * StorageAccessService reads `person_shares` itself, so it needs no import of this module).
 */
@Module({
  imports: [TypeOrmModule.forFeature([PersonShare]), WorkspacesModule, TokensModule, MyFilesModule, StorageModule],
  controllers: [PersonSharesController],
  providers: [PersonSharesService],
  exports: [PersonSharesService],
})
export class PersonSharesModule {}
