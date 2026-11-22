import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TeamsModule } from '../teams/teams.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessTokensService } from './access-tokens.service.js';
import { SigningKey } from './entities/signing-key.entity.js';
import { JwksController } from './jwks.controller.js';
import { MoveTicketsController } from './move-tickets.controller.js';
import { MoveTicketsService } from './move-tickets.service.js';
import { SigningKeysService } from './signing-keys.service.js';
import { StorageAccessService } from './storage-access.service.js';
import { StorageTokenController } from './storage-token.controller.js';

/** Signing keys, the JWK Set, storage access tokens and move tickets. */
@Module({
  imports: [TypeOrmModule.forFeature([SigningKey]), WorkspacesModule, TeamsModule],
  controllers: [JwksController, StorageTokenController, MoveTicketsController],
  providers: [SigningKeysService, AccessTokensService, StorageAccessService, MoveTicketsService],
  exports: [SigningKeysService, StorageAccessService],
})
export class TokensModule {}
