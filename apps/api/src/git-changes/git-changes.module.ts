import { Module } from '@nestjs/common';
import { GithubModule } from '../github/github.module.js';

/**
 * What an agent changed in a repo (contracts/git-changes.md): each turn's changes, kept so they
 * outlive the sandbox; the whole branch and its commits; viewed marks; and Undo this turn.
 */
// stream D fills this in (specs/git-changes.md)
@Module({ imports: [GithubModule] })
export class GitChangesModule {}
