import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ChatWorkDto } from '../dto/chat-work.dto.js';
import { ChatWorkService } from '../services/chat-work.service.js';

@ApiTags('Chats')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/chat-work')
export class ChatWorkController {
  constructor(private readonly work: ChatWorkService) {}

  @Get()
  @ApiOperation({
    summary: "What each of the caller's chats is about, what it changed, and what someone last typed in it",
    description:
      "For the chats of the caller's list (GET /v1/workspaces/{id}/chats, without the archived ones) that have something to say: the repo, file, project or team " +
      'each is about, the lines and files it changed, its pull request, and in a chat with other people the newest message a person typed. ' +
      'A shared chat shows only what the caller can open of what it touched.',
  })
  @ApiOkResponse({ type: ChatWorkDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ChatWorkDto> {
    return this.work.list(actor, id);
  }
}
