import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { FeedbackSentDto, SendFeedbackDto } from '../dto/feedback.dto.js';
import { FeedbackService } from '../services/feedback.service.js';

/** The Help menu's form on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"). */
@ApiTags('Feedback')
@Controller('v1/feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post()
  @HttpCode(201)
  // People in a suspended workspace can still reach support.
  @AllowedWhileSuspended()
  @ApiOperation({
    summary: 'Send feedback, a bug report or a support request',
    description:
      "Hosted Otterflo only, signed in in a browser. Kept privately and emailed to the deployment's inbox with Reply-To the person. A self-hosted server answers 404: its Help menu links out.",
  })
  @ApiCreatedResponse({ type: FeedbackSentDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'A field outside its rules.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key or a run token.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Not hosted Otterflo, or a workspace that isn't the person's." })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited` past 10 an hour, with `retryAfter` in seconds.' })
  send(@CurrentActor() actor: Actor, @Body() body: SendFeedbackDto): Promise<FeedbackSentDto> {
    return this.feedback.send(actor, body);
  }
}
