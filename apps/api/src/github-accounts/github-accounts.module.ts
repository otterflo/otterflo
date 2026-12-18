import { Module } from '@nestjs/common';
import { GithubModule } from '../github/github.module.js';

/**
 * People's own GitHub accounts (contracts/github-accounts.md): signing in through the GitHub App's
 * user authorization, their tokens, and who a write on a pull request acts as (`actorFor`).
 */
// stream A fills this in (specs/github-accounts.md)
@Module({ imports: [GithubModule] })
export class GithubAccountsModule {}
