import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentFilesModule } from '../agent-files/agent-files.module.js';
import { CloudModule } from '../cloud/cloud.module.js';
import { GithubModule } from '../github/github.module.js';
import { Member } from '../members/entities/member.entity.js';
import { GithubAccountsController } from './controllers/github-accounts.controller.js';
import { GithubFakeSignInController } from './controllers/github-fake-sign-in.controller.js';
import { GithubPersonLink } from './entities/github-person-link.entity.js';
import { GithubAccountsService } from './services/github-accounts.service.js';
import { GithubPersonTokensService } from './services/github-person-tokens.service.js';

/**
 * People's own GitHub accounts (contracts/github-accounts.md): signing in through the GitHub App's
 * user authorization, their tokens, and who a write on a pull request acts as (`actorFor`). The
 * tokens service hands the configured provider's calls (lib/github-calls.ts) the people's
 * credentials, so the pull request page's calls can act as a person.
 */
@Module({
  imports: [TypeOrmModule.forFeature([GithubPersonLink, Member]), GithubModule, CloudModule, AgentFilesModule],
  controllers: [
    GithubAccountsController,
    // GitHub's authorize page for the `fake` provider, and the fake cloud's people page (never in production).
    GithubFakeSignInController,
  ],
  providers: [GithubPersonTokensService, GithubAccountsService],
  exports: [GithubAccountsService],
})
export class GithubAccountsModule {}
