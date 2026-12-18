import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { notFound } from '../../common/lib/errors.js';
import {
  PullAutoMergeDto,
  PullCandidatesQueryDto,
  PullCommentDto,
  PullDraftDto,
  PullFilesQueryDto,
  PullFixDto,
  PullMergeDto,
  PullPreferDto,
  PullReplyDto,
  PullResolveDto,
  PullReviewDto,
  PullReviewersDto,
  PullRewriteDto,
  PullTimelineQueryDto,
  PullUpdateBranchDto,
  PullUpdateDto,
  PullViewedDto,
} from '../dto/pull-requests.dto.js';
import { PullDescriptionService } from '../services/pull-description.service.js';
import { PullReadsService } from '../services/pull-reads.service.js';
import { PullWritesService } from '../services/pull-writes.service.js';

/** A pull request's number in the path; anything else is not found. */
const NUMBER = new ParseIntPipe({ exceptionFactory: () => notFound('Pull request not found.') });

/**
 * A mounted repo's pull request, reviewed and merged in Otterflo (contracts/pull-request-review.md,
 * "REST"): for whoever can read the mount's folder; writes as `actorFor` decides.
 */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@ApiServiceUnavailableResponse({ type: ErrorResponse, description: "GitHub is off, the link is gone or suspended, or GitHub can't be reached now." })
@Controller('v1/plugins/repos/:mountId/pull-requests/:number')
export class PullRequestsController {
  constructor(
    private readonly reads: PullReadsService,
    private readonly writes: PullWritesService,
    private readonly description: PullDescriptionService,
  ) {}

  // --- reading -------------------------------------------------------------------------------------

  @Get()
  @ApiOperation({ summary: 'A pull request', description: 'The page: header, counts, checks, reviewers, the merge box and what the viewer may do.' })
  page(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number) {
    return this.reads.page(actor, mountId, number);
  }

  @Get('files')
  @ApiOperation({ summary: "A pull request's files", description: 'Its diff as DiffFiles, and the viewer\'s viewed marks.' })
  files(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Query() query: PullFilesQueryDto) {
    return this.reads.files(actor, mountId, number, query.path ?? null);
  }

  @Get('threads')
  @ApiOperation({ summary: "A pull request's review threads", description: "Every thread with its comments, and the viewer's draft comments." })
  threads(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number) {
    return this.reads.threads(actor, mountId, number);
  }

  @Get('timeline')
  @ApiOperation({ summary: "A pull request's timeline", description: 'Oldest first, 50 at a time.' })
  timeline(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Query() query: PullTimelineQueryDto) {
    return this.reads.timeline(actor, mountId, number, query.cursor ?? null);
  }

  @Get('checks')
  @ApiOperation({ summary: "The checks on a pull request's head" })
  checks(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number) {
    return this.reads.checks(actor, mountId, number);
  }

  @Get('checks/:checkId/log')
  @ApiOperation({ summary: "The end of a failed GitHub Actions job's log" })
  checkLog(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('checkId') checkId: string) {
    return this.reads.checkLog(actor, mountId, number, checkId);
  }

  @Get('commits')
  @ApiOperation({ summary: "A pull request's commits" })
  commits(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number) {
    return this.reads.commits(actor, mountId, number);
  }

  @Get('commits/:sha')
  @ApiOperation({ summary: "One commit's diff" })
  commit(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('sha') sha: string) {
    return this.reads.commit(actor, mountId, number, sha);
  }

  @Get('reviewers/candidates')
  @ApiOperation({ summary: 'Who may be asked to review', description: 'At most 20, the author left out.' })
  candidates(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Query() query: PullCandidatesQueryDto) {
    return this.reads.candidates(actor, mountId, number, query.q ?? '');
  }

  // --- comments, threads and drafts ----------------------------------------------------------------

  @Post('comments')
  @ApiOperation({ summary: 'Comment', description: 'With `anchor` and `commitId`, a new thread on a line; without, a comment in the conversation.' })
  comment(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullCommentDto) {
    return this.writes.comment(actor, mountId, number, body);
  }

  @Post('threads/:threadId/replies')
  @ApiOperation({ summary: 'Reply in a thread' })
  reply(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('threadId') threadId: string, @Body() body: PullReplyDto) {
    return this.writes.reply(actor, mountId, number, threadId, body);
  }

  @Put('threads/:threadId/resolved')
  @ApiOperation({ summary: 'Resolve or unresolve a thread' })
  resolve(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('threadId') threadId: string, @Body() body: PullResolveDto) {
    return this.writes.resolve(actor, mountId, number, threadId, body);
  }

  @Put('drafts/:draftId')
  @ApiOperation({ summary: 'Save a draft line comment', description: 'The browser makes its UUID; at most 100 per person and pull request.' })
  saveDraft(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('draftId') draftId: string, @Body() body: PullDraftDto) {
    return this.writes.saveDraft(actor, mountId, number, draftId, body);
  }

  @Delete('drafts/:draftId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a draft line comment' })
  async deleteDraft(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('draftId') draftId: string): Promise<void> {
    await this.writes.deleteDraft(actor, mountId, number, draftId);
  }

  // --- reviews, viewed, reviewers ------------------------------------------------------------------

  @Post('reviews')
  @ApiOperation({ summary: 'Submit a review', description: "Comment, Approve or Request changes, with the viewer's drafts as its line comments." })
  review(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullReviewDto) {
    return this.writes.review(actor, mountId, number, body);
  }

  @Put('viewed')
  @ApiOperation({ summary: 'Mark a file viewed', description: "Kept in Otterflo, and marked on GitHub too when the person connected GitHub." })
  viewed(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullViewedDto) {
    return this.writes.viewed(actor, mountId, number, { path: body.path, viewed: body.viewed, blobSha: body.blobSha ?? null });
  }

  @Post('reviewers')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask for reviews' })
  requestReviewers(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullReviewersDto) {
    return this.writes.requestReviewers(actor, mountId, number, body);
  }

  @Delete('reviewers/:login')
  @ApiOperation({ summary: 'Stop asking someone for a review' })
  removeReviewer(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Param('login') login: string) {
    return this.writes.removeReviewer(actor, mountId, number, login);
  }

  // --- title, description, rewrite, close ----------------------------------------------------------

  @Patch()
  @ApiOperation({ summary: 'Edit, close or reopen', description: '`title` and `body` edit; `state` closes or reopens.' })
  update(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullUpdateDto) {
    return this.writes.update(actor, mountId, number, body);
  }

  @Post('rewrite')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rewrite with AI', description: "One call on the workspace's fast model, billed like a search answer. Not saved: Use it saves it." })
  rewrite(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullRewriteDto) {
    return this.description.rewrite(actor, mountId, number, body.instruction ?? null);
  }

  // --- merging -------------------------------------------------------------------------------------

  @Post('merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Merge', description: 'With one of the methods the repo allows, while the head is still `sha`.' })
  merge(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullMergeDto) {
    return this.writes.merge(actor, mountId, number, body);
  }

  @Put('auto-merge')
  @ApiOperation({ summary: 'Merge when checks pass' })
  autoMergeOn(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullAutoMergeDto) {
    return this.writes.autoMergeOn(actor, mountId, number, body);
  }

  @Delete('auto-merge')
  @ApiOperation({ summary: 'Cancel auto-merge' })
  autoMergeOff(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullPreferDto) {
    return this.writes.autoMergeOff(actor, mountId, number, body?.prefer);
  }

  @Post('update-branch')
  @HttpCode(202)
  @ApiOperation({ summary: 'Update branch', description: "Brings the base's new commits into the head: a merge by default, or a rebase." })
  async updateBranch(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullUpdateBranchDto): Promise<void> {
    await this.writes.updateBranch(actor, mountId, number, body);
  }

  // --- asking Otterflo -----------------------------------------------------------------------------

  @Post('fix')
  @ApiOperation({ summary: 'Ask Otterflo to fix', description: "Conflicts or a failed check: the linked conversation's run gets it, or a new run starts." })
  fix(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Param('number', NUMBER) number: number, @Body() body: PullFixDto) {
    return this.writes.fix(actor, mountId, number, body);
  }
}
