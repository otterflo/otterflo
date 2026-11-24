import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  InboxAutomationNoticeDto,
  ListAutomationNoticesQueryDto,
  MarkAutomationNoticesDoneDto,
  MarkAutomationNoticesDoneResultDto,
} from '../dto/automations.dto.js';
import { AutomationNoticesService } from '../services/automation-notices.service.js';

/** The Inbox's `automation_paused` items (contracts/automations.md, "Pausing"; contracts/product-api.md, "Inbox"). */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/automations')
export class AutomationInboxController {
  constructor(private readonly notices: AutomationNoticesService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's automation items, for the Inbox",
    description: '`automation_paused`: an automation of theirs was paused, or (owners and admins) one whose owner left. Newest first.',
  })
  @ApiOkResponse({ type: InboxAutomationNoticeDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListAutomationNoticesQueryDto): Promise<InboxAutomationNoticeDto[]> {
    return this.notices.list(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark automation items done', description: 'The items named in `noticeIds`, or with `all: true` every one still open. For the caller only.' })
  @ApiOkResponse({ type: MarkAutomationNoticesDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkAutomationNoticesDoneDto): Promise<MarkAutomationNoticesDoneResultDto> {
    return this.notices.markDone(actor, id, body);
  }
}
