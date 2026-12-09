import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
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
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AddTeamMemberDto, CreateTeamDto, TeamDto, UpdateTeamDto } from '../dto/teams.dto.js';
import { TeamsService } from '../services/teams.service.js';

@ApiTags('Teams')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/teams')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's teams (team folders), General first" })
  @ApiOkResponse({ type: TeamDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<TeamDto[]> {
    return this.teams.list(actor, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a team and its folder', description: 'Owners and admins. The creator joins the team.' })
  @ApiCreatedResponse({ type: TeamDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A team with that name exists.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateTeamDto): Promise<TeamDto> {
    return this.teams.create(actor, id, body);
  }

  @Patch(':teamId')
  @ApiOperation({
    summary: 'Rename, recolor or re-icon a team',
    description: 'Owners and admins. Renaming renames its folder. `customIcon` alone: anyone who can open the teamspace, as a person (never an API key or an agent).',
  })
  @ApiOkResponse({ type: TeamDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Body() body: UpdateTeamDto,
  ): Promise<TeamDto> {
    return this.teams.update(actor, id, teamId, body);
  }

  @Post(':teamId/members')
  @HttpCode(204)
  @ApiOperation({ summary: 'Add a workspace member to a team', description: 'Owners and admins. Idempotent.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async addMember(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Body() body: AddTeamMemberDto,
  ): Promise<void> {
    await this.teams.addMember(actor, id, teamId, body.userId);
  }

  @Delete(':teamId/members/:userId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove someone from a team',
    description: 'Owners and admins. Idempotent. Nobody can be removed from General.',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  async removeMember(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.teams.removeMember(actor, id, teamId, userId);
  }
}
