import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InboxJoinRequestDto, ListJoinInboxQueryDto } from '../../workspace-addresses/dto/workspace-addresses.dto.js';
import { JoinRequestsService } from '../../workspace-addresses/services/join-requests.service.js';

/**
 * The Inbox's `join_request` items (contracts/product-api.md, "Inbox"). The requests themselves are
 * the workspace addresses module's ("Asking to join").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/join-requests')
export class JoinRequestsInboxController {
  constructor(private readonly requests: JoinRequestsService) {}

  @Get()
  @ApiOperation({
    summary: 'Requests to join the workspace, for the Inbox',
    description:
      "For owners and admins: pending requests (Needs you) and the ones the caller answered. An answer by another owner or admin, or an " +
      'expiry, takes a request out. Members get []. Newest first. Answer with POST /v1/workspaces/{id}/join-requests/{requestId}/approve or /deny.',
  })
  @ApiOkResponse({ type: InboxJoinRequestDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListJoinInboxQueryDto): Promise<InboxJoinRequestDto[]> {
    return this.requests.inbox(actor, id, query);
  }
}
