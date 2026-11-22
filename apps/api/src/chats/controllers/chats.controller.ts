import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ChatDto, CreateChatDto, CreateMessageDto, MessageDto } from '../dto/chats.dto.js';
import { ChatsService } from '../services/chats.service.js';

@ApiTags('Chats')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class ChatsController {
  constructor(private readonly chats: ChatsService) {}

  @Get('workspaces/:id/chats')
  @ApiOperation({ summary: "The caller's chats in a workspace, most recently active first" })
  @ApiOkResponse({ type: ChatDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ChatDto[]> {
    return this.chats.list(actor, id);
  }

  @Post('workspaces/:id/chats')
  @ApiOperation({ summary: 'Start a chat' })
  @ApiCreatedResponse({ type: ChatDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateChatDto): Promise<ChatDto> {
    return this.chats.create(actor, id, body.title);
  }

  @Get('chats/:chatId')
  @ApiOperation({ summary: 'A chat the caller started' })
  @ApiOkResponse({ type: ChatDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.get(actor, chatId);
  }

  @Get('chats/:chatId/messages')
  @ApiOperation({ summary: "A chat's messages, oldest first" })
  @ApiOkResponse({ type: MessageDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  messages(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<MessageDto[]> {
    return this.chats.listMessages(actor, chatId);
  }

  @Post('chats/:chatId/messages')
  @ApiOperation({
    summary: 'Add a message',
    description:
      'Saved as a `user` message from the caller. When the message names an agent, or the chat or workspace has one, ' +
      "it also starts a run and the message's `runId` names it; follow it with GET /v1/runs/{runId}/events. " +
      'A chat runs one agent run at a time (409 while one is going).',
  })
  @ApiCreatedResponse({ type: MessageDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'An agent run is still going in this chat.' })
  post(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Body() body: CreateMessageDto,
  ): Promise<MessageDto> {
    return this.chats.postMessage(actor, chatId, body);
  }
}
