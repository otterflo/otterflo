import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InboxReviewDto, ListReviewsQueryDto, MarkDoneDto, MarkDoneResultDto } from '../dto/inbox.dto.js';
import { InboxService } from '../services/inbox.service.js';

@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get('reviews')
  @ApiOperation({
    summary: "The caller's reviews, for the Inbox",
    description:
      'Their runs that ended with changed files (a fix run with its `path`), and task runs that put their task in review, newest first. Each says how many of its ' +
      'files the caller kept or rewound, the lines it changed, and whether it is handled: marked done, or every file kept or rewound.',
  })
  @ApiOkResponse({ type: InboxReviewDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  reviews(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListReviewsQueryDto): Promise<InboxReviewDto[]> {
    return this.inbox.reviews(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark reviews done',
    description:
      'The runs named in `runIds`, or with `all: true` every review still open (Mark all done). Only the caller\'s own; runs that are not ' +
      'theirs, have not ended, or are done already are left out. Approvals are answered, never marked done.',
  })
  @ApiOkResponse({ type: MarkDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `runIds` nor `all`.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkDoneDto): Promise<MarkDoneResultDto> {
    return this.inbox.markDone(actor, id, body);
  }

  @Delete('done/:runId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Undo done', description: 'Puts a review the caller marked done back, unless every one of its files is kept or rewound.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Not a run of the caller that has ended.' })
  async undo(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('runId') runId: string): Promise<void> {
    await this.inbox.undoDone(actor, id, runId);
  }
}
