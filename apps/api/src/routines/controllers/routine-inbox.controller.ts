import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  InboxRoutineNoticeDto,
  ListRoutineNoticesQueryDto,
  MarkRoutineNoticesDoneDto,
  MarkRoutineNoticesDoneResultDto,
} from '../dto/routines.dto.js';
import { RoutineNoticesService } from '../services/routine-notices.service.js';

/** The Inbox's `routine_paused` items (contracts/routines.md, "Pausing"; contracts/product-api.md, "Inbox"). */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/routines')
export class RoutineInboxController {
  constructor(private readonly notices: RoutineNoticesService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's routine items, for the Inbox",
    description: '`routine_paused`: a routine of theirs was paused, or (owners and admins) one whose owner left. Newest first.',
  })
  @ApiOkResponse({ type: InboxRoutineNoticeDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListRoutineNoticesQueryDto): Promise<InboxRoutineNoticeDto[]> {
    return this.notices.list(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark routine items done', description: 'The items named in `noticeIds`, or with `all: true` every one still open. For the caller only.' })
  @ApiOkResponse({ type: MarkRoutineNoticesDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkRoutineNoticesDoneDto): Promise<MarkRoutineNoticesDoneResultDto> {
    return this.notices.markDone(actor, id, body);
  }
}
