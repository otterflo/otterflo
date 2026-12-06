import { Body, Controller, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AnswerChatDto, AskAnswerDto } from '../dto/search-answers.dto.js';
import { AnswerChatsService } from '../services/answer-chats.service.js';
import { SearchAnswersService } from '../services/search-answers.service.js';

@ApiTags('Search')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class SearchAnswersController {
  constructor(
    private readonly answers: SearchAnswersService,
    private readonly chats: AnswerChatsService,
  ) {}

  @Post('workspaces/:id/search/answers')
  @ApiOperation({
    summary: 'Answer a question from what the caller can open',
    description:
      'Server-sent events: `answer.started` (the sources), `answer.delta`, then `answer.completed`, `answer.failed` or `answer.none`. ' +
      'The sources are what search finds for the caller, with the same hidden parts. Refusals (no model, a spent budget) are JSON errors before the stream. ' +
      'Closing the stream cancels the answer (contracts/search.md, "Answers").',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`invalid`, or `model_unpriced` when a budget charges the caller and the model has no price.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`budget_spent`, `included_spent`, `plan_limit`, `email_unverified`, or a team the caller is not in.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The workspace, the team, or a parent answer that is not kept.' })
  @ApiConflictResponse({ type: ErrorResponse, description: '`no_model`: no model can answer in this workspace.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  async ask(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: AskAnswerDto, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.answers.ask(actor, id, body, req, res);
  }

  @Post('workspaces/:id/search/answers/:answerId/chat')
  @ApiOperation({
    summary: 'Open an answer as a chat',
    description: "The answer's thread as a chat of the caller's: each question, and Otterflo's answer with its sources linked. Once made, the same chat again (200).",
  })
  @ApiCreatedResponse({ type: AnswerChatDto })
  @ApiOkResponse({ type: AnswerChatDto, description: 'The chat made before.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Not the caller's answer, or no longer kept (24 hours)." })
  async openAsChat(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('answerId') answerId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AnswerChatDto> {
    const { chatId, created } = await this.chats.open(actor, id, answerId);
    res.status(created ? 201 : 200);
    return { chatId };
  }
}
