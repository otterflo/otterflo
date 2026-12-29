import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { GitChangesModule } from '../git-changes/git-changes.module.js';
import { GithubAccountsModule } from '../github-accounts/github-accounts.module.js';
import { GithubModule } from '../github/github.module.js';
import { GithubToolsService } from '../github/services/github-tools.service.js';
import { PullOpenerService } from '../github/services/pull-opener.service.js';
import { SearchAnswersModule } from '../search-answers/search-answers.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { CodeChangesController } from './controllers/code-changes.controller.js';
import { PullListController } from './controllers/pull-list.controller.js';
import { PullRequestsController } from './controllers/pull-requests.controller.js';
import { GithubPostedComment } from './entities/github-posted-comment.entity.js';
import { GithubPullBody } from './entities/github-pull-body.entity.js';
import { GithubReviewDraft } from './entities/github-review-draft.entity.js';
import { PullRequestRewrite } from './entities/pull-request-rewrite.entity.js';
import { PULL_ACTORS, PULL_VIEWS } from './lib/seams.js';
import { AccountActors } from './services/account-actors.service.js';
import { CodeChangesService } from './services/code-changes.service.js';
import { GitChangesPullViews } from './services/git-changes-views.service.js';
import { PullAboutsService } from './services/pull-abouts.service.js';
import { OpenPullsService } from './services/open-pulls.service.js';
import { PullDescriptionService } from './services/pull-description.service.js';
import { PullEventsService } from './services/pull-events.service.js';
import { PullGithubService } from './services/pull-github.service.js';
import { PullListService } from './services/pull-list.service.js';
import { PullReadsService } from './services/pull-reads.service.js';
import { PullRecordsService } from './services/pull-records.service.js';
import { PullReviewToolsService } from './services/pull-review-tools.service.js';
import { PullWritesService } from './services/pull-writes.service.js';

/**
 * A mounted repo's pull requests, reviewed and merged in Otterflo (contracts/pull-request-review.md):
 * the page's reads, comments, reviews, merges, Rewrite with AI, the AI-written description at open
 * and the agents' review tools.
 *
 * Two seams meet the streams built beside this one: PULL_ACTORS (who a person's write acts as:
 * stream A's GithubAccountsService, in the page's words) and PULL_VIEWS (viewed marks: stream D's
 * GitViewsService, through GitChangesPullViews).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([GithubPostedComment, GithubReviewDraft, GithubPullBody, PullRequestRewrite]),
    GithubModule,
    GitChangesModule,
    GithubAccountsModule,
    SearchAnswersModule,
    SpendModule,
    AboutKindsModule,
    WorkspacesModule,
    // Which folders a reader can open: whether the task a pull request is for is theirs to see.
    SharingModule,
  ],
  // The pull request page's routes, the repo page's list (contracts/github.md, "The repo page"), and
  // the changes across repos ("Changes across repos").
  controllers: [PullRequestsController, PullListController, CodeChangesController],
  providers: [
    PullGithubService,
    PullListService,
    // Each repo's open pull requests, kept, and the changes made of them.
    OpenPullsService,
    CodeChangesService,
    PullRecordsService,
    PullReadsService,
    PullWritesService,
    PullEventsService,
    PullDescriptionService,
    PullReviewToolsService,
    // A message about a pull request (contracts/product-api.md, "What a message is about").
    PullAboutsService,
    AccountActors,
    GitChangesPullViews,
    { provide: PULL_ACTORS, useExisting: AccountActors },
    { provide: PULL_VIEWS, useExisting: GitChangesPullViews },
  ],
  exports: [PullReadsService, PullWritesService, PULL_ACTORS],
})
export class PullRequestsModule implements OnModuleInit {
  constructor(
    private readonly opener: PullOpenerService,
    private readonly tools: GithubToolsService,
    private readonly description: PullDescriptionService,
    private readonly reviewTools: PullReviewToolsService,
  ) {}

  onModuleInit(): void {
    // The GitHub module opens pull requests and serves the GitHub tools; the writer and the review tools live here.
    this.opener.useDescriptionWriter(this.description);
    this.tools.useReviewTools(this.reviewTools);
  }
}
