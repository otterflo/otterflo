import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InboxBudgetNoticeDto, ListBudgetNoticesQueryDto, MarkBudgetNoticesDoneDto, MarkBudgetNoticesDoneResultDto } from '../../spend/dto/spend.dto.js';
import { BudgetNoticesService } from '../../spend/services/budget-notices.service.js';

/**
 * The Inbox's `budget_warning` and `budget_spent` items (contracts/product-api.md, "Inbox"). The
 * budgets are the spend module's (contracts/spend.md, "At 80% and 100%").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/budgets')
export class BudgetNoticesInboxController {
  constructor(private readonly notices: BudgetNoticesService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's budget items, for the Inbox",
    description:
      '`budget_warning`: a monthly budget reached 80%. `budget_spent`: it reached 100%, or refused a run or a slice. For owners and admins; ' + 'members get none. Newest first.',
  })
  @ApiOkResponse({ type: InboxBudgetNoticeDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListBudgetNoticesQueryDto): Promise<InboxBudgetNoticeDto[]> {
    return this.notices.list(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark budget items done', description: 'The items named in `noticeIds`, or with `all: true` every one still open. For the caller only.' })
  @ApiOkResponse({ type: MarkBudgetNoticesDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `noticeIds` nor `all`.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkBudgetNoticesDoneDto): Promise<MarkBudgetNoticesDoneResultDto> {
    return this.notices.markDone(actor, id, body);
  }
}
