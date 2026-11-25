import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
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
import { InboxJoinRequestDto } from '../dto/workspace-addresses.dto.js';
import { JoinRequestsService } from '../services/join-requests.service.js';

const NOT_PENDING = 'The request was approved, denied or has expired already: `error.details.status` says which.';

/** Answering requests to join (contracts/product-api.md, "Asking to join"). Owners and admins, signed in. */
@ApiTags('Workspaces')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/join-requests')
export class JoinRequestsController {
  constructor(private readonly requests: JoinRequestsService) {}

  @Post(':requestId/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a request to join',
    description:
      'Adds the person as a member, in General only, and lifts a removal\'s domain join block on them. Someone who became a member ' +
      'meanwhile stays as they are. They get an email with a link to the workspace. Owners and admins, signed in.',
  })
  @ApiOkResponse({ type: InboxJoinRequestDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Not a workspace the caller is in, or not this workspace's request." })
  @ApiConflictResponse({ type: ErrorResponse, description: NOT_PENDING })
  approve(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string): Promise<InboxJoinRequestDto> {
    return this.requests.approve(actor, id, requestId);
  }

  @Post(':requestId/deny')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deny a request to join', description: 'They can ask again 7 days later. Owners and admins, signed in.' })
  @ApiOkResponse({ type: InboxJoinRequestDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Not a workspace the caller is in, or not this workspace's request." })
  @ApiConflictResponse({ type: ErrorResponse, description: NOT_PENDING })
  deny(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string): Promise<InboxJoinRequestDto> {
    return this.requests.deny(actor, id, requestId);
  }
}
