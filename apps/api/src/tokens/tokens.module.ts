import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TeamsModule } from '../teams/teams.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessTokensService } from './access-tokens.service.js';
import { SigningKey } from './entities/signing-key.entity.js';
import { JwksController } from './jwks.controller.js';
import { SigningKeysService } from './signing-keys.service.js';
import { StorageAccessService } from './storage-access.service.js';
import { StorageTokenController } from './storage-token.controller.js';

/** Signing keys, the JWK Set, and storage access tokens. */
@Module({
  imports: [TypeOrmModule.forFeature([SigningKey]), WorkspacesModule, TeamsModule],
  controllers: [JwksController, StorageTokenController],
  providers: [SigningKeysService, AccessTokensService, StorageAccessService],
  exports: [SigningKeysService, StorageAccessService],
})
export class TokensModule {}
