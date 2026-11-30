import { Controller, Delete, Get, HttpCode, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { TaskWorkspaceQueryDto } from '../../tasks/dto/tasks.dto.js';
import { SessionEnvelopeDto } from '../dto/sessions.dto.js';
import { SessionsService } from '../services/sessions.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

/**
 * A person's session in a chat or on a task, and Start fresh (contracts/agent-runs.md,
 * "Sessions"): the sandbox its runs share, paused between them.
 */
@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get('chats/:chatId/session')
  @ApiOperation({
    summary: "Your session in a chat",
    description: "The caller's own live session in the chat, or `session: null`. Each person who sends messages has their own.",
  })
  @ApiOkResponse({ type: SessionEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "A chat the caller can't open." })
  async chat(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<SessionEnvelopeDto> {
    return { session: await this.sessions.forChat(actor, chatId) };
  }

  @Delete('chats/:chatId/session')
  @AllowedWhileSuspended()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Start fresh in a chat',
    description: "Ends the caller's session in the chat and removes its sandbox; the next message starts a new one. 204 also when there is none.",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A run is still going in the session.' })
  async dropChat(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<void> {
    await this.sessions.dropChat(actor, chatId);
  }

  @Get('tasks/:taskId/session')
  @ApiOperation({ summary: 'Your session on a task', description: "The caller's own live session on the task, or `session: null`." })
  @ApiOkResponse({ type: SessionEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "A task the caller can't see." })
  async task(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<SessionEnvelopeDto> {
    return { session: await this.sessions.forTask(actor, taskId, query.workspaceId) };
  }

  @Delete('tasks/:taskId/session')
  @AllowedWhileSuspended()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Start fresh on a task',
    description: "Ends the caller's session on the task and removes its sandbox; the next run copies the folder in again. 204 also when there is none.",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A run of the caller is still going on the task.' })
  async dropTask(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<void> {
    await this.sessions.dropTask(actor, taskId, query.workspaceId);
  }
}
