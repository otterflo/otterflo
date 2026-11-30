import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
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
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateInvitationDto, InvitationDto } from '../dto/invitations.dto.js';
import { InvitationsService } from '../services/invitations.service.js';
import { SuspensionGate } from '../../workspaces/services/suspension-gate.service.js';

@ApiTags('Invitations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly suspensions: SuspensionGate,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Pending invitations', description: 'Owners and admins.' })
  @ApiOkResponse({ type: InvitationDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<InvitationDto[]> {
    return this.invitations.list(actor, id);
  }

  @Post()
  @ApiOperation({
    summary: 'Invite someone by email',
    description:
      'Owners and admins, signed in. Emails a link to WEB_URL/invite/:invitationId, valid for 7 days. ' +
      'Accepting (Better Auth `organization.acceptInvitation`) adds them to General and to `teamIds`. ' +
      'Inviting the same address again replaces the pending invitation.',
  })
  @ApiCreatedResponse({ type: InvitationDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'They are already a member.' })
  async create(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: CreateInvitationDto,
  ): Promise<InvitationDto> {
    // A suspended workspace invites no one; its members are told why, anyone else gets the usual 404 (contracts/product-api.md, "Suspended workspaces").
    await this.suspensions.refuseMember(actor.userId, id);
    return this.invitations.create(req, res, actor, id, body);
  }

  @Delete(':invitationId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel an invitation', description: 'Owners and admins. Canceling one that is canceled already changes nothing.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The invitee already accepted or declined it.' })
  async cancel(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('invitationId') invitationId: string,
  ): Promise<void> {
    await this.invitations.cancel(actor, id, invitationId);
  }
}
