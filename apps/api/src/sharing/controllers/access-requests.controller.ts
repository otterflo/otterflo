import { Body, Controller, Delete, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AccessRequestDto, ApproveAccessRequestDto, CreateAccessRequestDto, DenyAccessRequestDto } from '../dto/access-requests.dto.js';
import { RATE_LIMITS } from '../lib/access-requests.js';
import { AccessRequestRateLimited, AccessRequestsService } from '../services/access-requests.service.js';

const WHO_ANSWERS =
  "The chat's creator answers while they are a member of the workspace; once they have left it, its owners and admins do. Nobody answers their own request.";
const NOT_OPEN = 'The request was answered, withdrawn or has expired: `error.details.status` says which.';

/** Requests for access to a chat (contracts/chat-sharing.md, "Requesting access"). */
@ApiTags('Chats')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/chats/:chatId/access-requests')
export class AccessRequestsController {
  constructor(private readonly requests: AccessRequestsService) {}

  @Post()
  @ApiOperation({
    summary: 'Ask for access to a chat',
    description:
      'A member of the workspace the chat isn\'t shared with asks to `view` or to `reply`; a member with `view` can ask for `reply`. ' +
      `${WHO_ANSWERS} One open request per person per chat; it expires after 7 days. At most ${RATE_LIMITS.person.max} requests an hour, ` +
      `and ${RATE_LIMITS.chat.max} a day for one chat. Signed in only.`,
  })
  @ApiCreatedResponse({ type: AccessRequestDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'They have that access already, the note is not plain text, or nobody can answer.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such chat, or the caller is not in its workspace.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A request of theirs is open on this chat: `error.details.request`.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async create(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Body() body: CreateAccessRequestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessRequestDto> {
    try {
      return await this.requests.create(actor, chatId, body);
    } catch (error) {
      if (error instanceof AccessRequestRateLimited) res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
  }

  @Post(':requestId/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a request for access',
    description:
      `${WHO_ANSWERS} Shares the chat with the requester at the access they asked for, or the lower one in \`access\`; ` +
      'access they have already is never lowered. Signed in only.',
  })
  @ApiOkResponse({ type: AccessRequestDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`access` is more than was requested.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Someone who may not answer it, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: NOT_OPEN })
  approve(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Param('requestId') requestId: string,
    @Body() body: ApproveAccessRequestDto,
  ): Promise<AccessRequestDto> {
    return this.requests.approve(actor, chatId, requestId, body);
  }

  @Post(':requestId/deny')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deny a request for access', description: `${WHO_ANSWERS} The requester gets an \`access_denied\` item in their Inbox. Signed in only.` })
  @ApiOkResponse({ type: AccessRequestDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'The note is not plain text.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Someone who may not answer it, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: NOT_OPEN })
  deny(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Param('requestId') requestId: string,
    @Body() body: DenyAccessRequestDto,
  ): Promise<AccessRequestDto> {
    return this.requests.deny(actor, chatId, requestId, body);
  }

  @Delete(':requestId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Withdraw a request for access', description: 'The requester only, signed in. Withdrawn already: 204 again.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Someone other than the requester, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The request was answered or has expired.' })
  async withdraw(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('requestId') requestId: string): Promise<void> {
    await this.requests.withdraw(actor, chatId, requestId);
  }
}
