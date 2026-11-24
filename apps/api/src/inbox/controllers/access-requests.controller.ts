import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  InboxAccessRequestDto,
  ListAccessInboxQueryDto,
  MarkAccessDoneDto,
  MarkAccessDoneResultDto,
} from '../../sharing/dto/access-requests.dto.js';
import { AccessRequestsService } from '../../sharing/services/access-requests.service.js';

/**
 * The Inbox's `access_request` and `access_denied` items (contracts/product-api.md, "Inbox"). The
 * requests themselves are the sharing module's (contracts/chat-sharing.md, "Requesting access").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/access-requests')
export class AccessRequestsInboxController {
  constructor(private readonly requests: AccessRequestsService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's requests for access, for the Inbox",
    description:
      '`access_request`: requests for access to chats the caller answers for (the chats they created, or as an owner or admin those whose ' +
      'creator left), open or answered by them. `access_denied`: requests of theirs that were denied, until marked done. Newest first.',
  })
  @ApiOkResponse({ type: InboxAccessRequestDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListAccessInboxQueryDto): Promise<InboxAccessRequestDto[]> {
    return this.requests.inbox(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark denials done',
    description: "The caller's denied requests named in `requestIds`, or with `all: true` every one still open. Others are left out.",
  })
  @ApiOkResponse({ type: MarkAccessDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `requestIds` nor `all`.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkAccessDoneDto): Promise<MarkAccessDoneResultDto> {
    return this.requests.markDone(actor, id, body);
  }
}
