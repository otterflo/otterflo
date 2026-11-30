import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InstructionsInboxQueryDto, InstructionsRequestDto, MarkInstructionsDoneDto } from '../dto/instructions.dto.js';
import { InstructionRequestsService } from '../services/instruction-requests.service.js';

/**
 * The Inbox's `instructions_request` (owners and admins, until answered or expired) and
 * `instructions_outcome` (the asker, until marked done) items (contracts/agents-anywhere.md,
 * "Instructions").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/instructions')
export class InstructionsInboxController {
  constructor(private readonly requests: InstructionRequestsService) {}

  @Get()
  @ApiOperation({
    summary: "Agents' requests to change instructions, for the Inbox",
    description:
      '`instructions_request`: for owners and admins, open while it waits, handled once they answered it. `instructions_outcome`: the caller\'s own, open until they mark it done. Newest first.',
  })
  @ApiOkResponse({ type: InstructionsRequestDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: InstructionsInboxQueryDto): Promise<InstructionsRequestDto[]> {
    return this.requests.inbox(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark outcomes done', description: "The caller's own answered or expired requests named in `requestIds`, or with `all: true` every one still open." })
  @ApiOkResponse({ schema: { type: 'object', properties: { requestIds: { type: 'array', items: { type: 'string' } } } } })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkInstructionsDoneDto): Promise<{ requestIds: string[] }> {
    return this.requests.markDone(actor, id, body);
  }
}
