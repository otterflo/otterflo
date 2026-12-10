import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MessageDto, SendRunMessageDto } from '../dto/chats.dto.js';
import { ChatsService } from '../services/chats.service.js';

/** Messages to a chat's agent while it works (contracts/agent-runs.md, "Messages while a run works"). */
@ApiTags('Chats')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class RunMessagesController {
  constructor(private readonly chats: ChatsService) {}

  @Post('runs/:runId/messages')
  @ApiOperation({
    summary: 'Send a message to an agent while it works',
    description:
      "Saved in the run's chat like any message, with `delivery`: `steer` reaches the agent after its current step, `follow_up` after its " +
      'current work, and the run goes on either way. Who may send is who may send a chat message. Only the run\'s own person, signed in, puts ' +
      "words into the run: the message has the run's `runId` and `delivery.state: \"queued\"` until the agent has it (`message.delivered` on the " +
      "run's events). Anyone else's is held (`runId` null) and starts the chat's next run, acting for them, when this one ends. A run that has " +
      "ended takes none: the message goes as the chat's next message, as POST /v1/chats/{chatId}/messages, and `runId` names the run it starts.",
  })
  @ApiCreatedResponse({ type: MessageDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "A task run, an attachment the caller can't open, or an agent that can't start." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member with view access, or the chat isn\'t shared with the caller.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such run, or the caller can\'t see it.' })
  send(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Body() body: SendRunMessageDto): Promise<MessageDto> {
    return this.chats.sendToRun(actor, runId, body);
  }
}
