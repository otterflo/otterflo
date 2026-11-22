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
import { CreateMoveTicketDto, MoveTicketDto } from '../dto/tokens.dto.js';
import { MoveTicketsService } from '../services/move-tickets.service.js';

@ApiTags('Storage access')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/move-tickets')
export class MoveTicketsController {
  constructor(private readonly tickets: MoveTicketsService) {}

  @Post()
  @ApiOperation({
    summary: 'A ticket to move a node into another team folder',
    description: 'The storage service moves a node across team folders only with one. You need to be able to change both folders.',
  })
  @ApiCreatedResponse({ type: MoveTicketDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'A team folder, a target that is a file, or a move within one team folder.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The node or folder is not there, or you cannot see it.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateMoveTicketDto): Promise<MoveTicketDto> {
    return this.tickets.issue(actor, id, body);
  }
}
