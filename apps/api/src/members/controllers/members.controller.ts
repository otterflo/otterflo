import { Body, Controller, Delete, Get, HttpCode, Param, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MemberDto, UpdateMemberDto } from '../dto/members.dto.js';
import { MembersService } from '../services/members.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Workspaces')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  @ApiOperation({
    summary: "The workspace's members",
    description: "`teamIds` lists the teams the caller can see: all of them for owners and admins, the caller's own for members.",
  })
  @ApiOkResponse({ type: MemberDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<MemberDto[]> {
    return this.members.list(actor, id);
  }

  @Patch(':userId')
  @ApiOperation({
    summary: "Change someone's role",
    description:
      'Owners change anyone. Admins change members and admins, and make nobody an owner. Needs a signed-in person ' +
      '(not an API key).',
  })
  @ApiOkResponse({ type: MemberDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: '`last_owner`: the workspace would have no owner left.' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() body: UpdateMemberDto,
  ): Promise<MemberDto> {
    return this.members.updateRole(actor, id, userId, body.role);
  }

  @Delete(':userId')
  @AllowedWhileSuspended()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove someone from the workspace, or leave it',
    description:
      'Owners remove anyone; admins remove members and admins; anyone can remove themselves. Their team ' +
      'memberships and their API keys for this workspace go, and the runs they started here stop. Needs a ' +
      'signed-in person (not an API key).',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: '`last_owner`: the workspace would have no owner left.' })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('userId') userId: string): Promise<void> {
    await this.members.remove(actor, id, userId);
  }
}
