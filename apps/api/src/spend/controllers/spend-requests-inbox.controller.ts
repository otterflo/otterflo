import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ListSpendRequestsQueryDto, MarkSpendRequestsDoneDto, MarkSpendRequestsDoneResultDto, SpendRequestDto } from '../dto/spend-requests.dto.js';
import { SpendRequestsService } from '../services/spend-requests.service.js';

/**
 * The Inbox's requests to go over a budget (contracts/spend.md, "Asking to go over"): the ones an
 * owner or admin answers, and each person's own, with their outcome.
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/spend-requests')
export class SpendRequestsInboxController {
  constructor(private readonly requests: SpendRequestsService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's requests to go over a budget, for the Inbox",
    description:
      '`role: "approver"`: others\' requests an owner or admin can answer, open or answered by them. `role: "asker"`: the caller\'s own, ' +
      'until they mark the outcome done. Newest first.',
  })
  @ApiOkResponse({ type: SpendRequestDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListSpendRequestsQueryDto): Promise<SpendRequestDto[]> {
    return this.requests.inbox(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark outcomes done', description: "The caller's own answered or expired requests named in `requestIds`, or with `all: true` every one still open." })
  @ApiOkResponse({ type: MarkSpendRequestsDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkSpendRequestsDoneDto): Promise<MarkSpendRequestsDoneResultDto> {
    return this.requests.markDone(actor, id, body);
  }
}
