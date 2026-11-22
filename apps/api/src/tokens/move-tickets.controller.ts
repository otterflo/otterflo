import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { ErrorResponse } from '../common/dto.js';
import { MoveTicketsService } from './move-tickets.service.js';

export class CreateMoveTicketDto {
  @ApiProperty({ format: 'uuid', description: 'The node to move.' })
  @IsUUID()
  nodeId: string;

  @ApiProperty({ format: 'uuid', description: 'The folder it moves into, in another team folder.' })
  @IsUUID()
  parentId: string;
}

export class MoveTicketDto {
  @ApiProperty({ description: 'Send it as `moveTicket` with the move: PATCH /v1/nodes/{nodeId} on the storage service.' })
  ticket: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Tickets live 2 minutes.' })
  expiresAt: Date;
}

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
