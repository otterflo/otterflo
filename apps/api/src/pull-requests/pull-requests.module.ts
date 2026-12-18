import { Module } from '@nestjs/common';
import { GitChangesModule } from '../git-changes/git-changes.module.js';
import { GithubAccountsModule } from '../github-accounts/github-accounts.module.js';
import { GithubModule } from '../github/github.module.js';

/**
 * A mounted repo's pull requests, reviewed and merged in Otterflo (contracts/pull-request-review.md):
 * the page's reads, comments, reviews, merges, Rewrite with AI and the agents' review tools.
 */
// stream R fills this in (specs/pull-request-review.md)
@Module({ imports: [GithubModule, GitChangesModule, GithubAccountsModule] })
export class PullRequestsModule {}
