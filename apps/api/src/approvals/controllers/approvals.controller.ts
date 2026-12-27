import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ApprovalDto, DecideApprovalDto, ListApprovalsQuery } from '../dto/approvals.dto.js';
import { ApprovalsService } from '../services/approvals.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get('workspaces/:id/approvals')
  @ApiOperation({
    summary: "The caller's approvals, for the Inbox",
    description:
      'Pending ones unless `status` says otherwise: `all`, or statuses separated by commas (`allowed,denied,expired` for what the caller handled). ' +
      'Newest first, by when each was answered or ended (a pending one: when it was asked). `since` keeps those from then on; `limit` 1–200.',
  })
  @ApiOkResponse({ type: ApprovalDto, isArray: true })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'An unknown status.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListApprovalsQuery): Promise<ApprovalDto[]> {
    return this.approvals.list(actor, id, query);
  }

  @Get('approvals/:approvalId')
  @ApiOperation({
    summary: 'One approval',
    description:
      "For the card's own page, which an agent's terminal links to (contracts/agents-anywhere.md, \"Asking\"). Only the person it asks: anyone else gets 404. " +
      'A pending card past its `expiresAt` is expired.',
  })
  @ApiOkResponse({ type: ApprovalDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('approvalId') approvalId: string): Promise<ApprovalDto> {
    return this.approvals.get(actor, approvalId);
  }

  @Post('approvals/:approvalId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Answer an approval',
    description:
      'Only the person the run acts for can answer, signed in: an API key gets 403. `always_allow` also allows the ' +
      "tool for them from now on, in this workspace. With `deny`, `message` goes back to the agent as the reason. The run then resumes.",
  })
  @ApiOkResponse({ type: ApprovalDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Sent with an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already answered, the run ended, the card expired (past `expiresAt`), or its write was too big to keep.' })
  decide(@CurrentActor() actor: Actor, @Param('approvalId') approvalId: string, @Body() body: DecideApprovalDto): Promise<ApprovalDto> {
    return this.approvals.decide(actor, approvalId, body);
  }
}
