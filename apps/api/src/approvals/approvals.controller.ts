import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { ErrorResponse } from '../common/dto.js';
import { ApprovalDto, DecideApprovalDto } from './approvals.dto.js';
import { ApprovalsService } from './approvals.service.js';
import { APPROVAL_STATUSES, type ApprovalStatus } from './entities/approval.entity.js';

const STATUS_FILTERS = [...APPROVAL_STATUSES, 'all'] as const;

export class ListApprovalsQuery {
  @ApiPropertyOptional({ enum: STATUS_FILTERS, default: 'pending' })
  @IsOptional()
  @IsIn(STATUS_FILTERS)
  status?: ApprovalStatus | 'all';
}

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get('workspaces/:id/approvals')
  @ApiOperation({ summary: "The caller's approvals, for the Inbox", description: 'Pending ones unless `status` says otherwise. Newest first.' })
  @ApiOkResponse({ type: ApprovalDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListApprovalsQuery): Promise<ApprovalDto[]> {
    return this.approvals.list(actor, id, query.status);
  }

  @Post('approvals/:approvalId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Answer an approval',
    description:
      'Only the person the run acts for can answer. `always_allow` also allows the tool for them from now on, in ' +
      "this workspace. With `deny`, `message` goes back to the agent as the reason. The run then resumes.",
  })
  @ApiOkResponse({ type: ApprovalDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already answered, or the run ended.' })
  decide(@CurrentActor() actor: Actor, @Param('approvalId') approvalId: string, @Body() body: DecideApprovalDto): Promise<ApprovalDto> {
    return this.approvals.decide(actor, approvalId, body);
  }
}
