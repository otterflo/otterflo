import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessTokensService } from './services/access-tokens.service.js';
import { SigningKey } from './entities/signing-key.entity.js';
import { JwksController } from './controllers/jwks.controller.js';
import { MoveTicketsController } from './controllers/move-tickets.controller.js';
import { MoveTicketsService } from './services/move-tickets.service.js';
import { SigningKeysService } from './services/signing-keys.service.js';
import { StorageAccessService } from './services/storage-access.service.js';
import { StorageTokenHooks } from './services/storage-token-hooks.js';
import { SystemStorageService } from './services/system-storage.service.js';
import { StorageTokenController } from './controllers/storage-token.controller.js';

/** Signing keys, the JWK Set, storage access tokens (Otterflo's own too) and move tickets. */
@Module({
  imports: [TypeOrmModule.forFeature([SigningKey]), WorkspacesModule, TeamsModule, MyFilesModule],
  controllers: [JwksController, StorageTokenController, MoveTicketsController],
  providers: [SigningKeysService, AccessTokensService, StorageAccessService, MoveTicketsService, SystemStorageService, StorageTokenHooks],
  exports: [SigningKeysService, StorageAccessService, SystemStorageService, StorageTokenHooks, AccessTokensService],
})
export class TokensModule {}
