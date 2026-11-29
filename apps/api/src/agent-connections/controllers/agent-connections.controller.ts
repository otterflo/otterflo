import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { invalid } from '../../common/lib/errors.js';
import { AgentConnectionDto, CONNECTION_SCOPES, type ConnectionScope, UpdateAgentConnectionDto } from '../dto/agent-connections.dto.js';
import { AgentConnectionsService } from '../services/agent-connections.service.js';

@ApiTags('Connected agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/agent-connections')
export class AgentConnectionsController {
  constructor(private readonly connections: AgentConnectionsService) {}

  @Get()
  @ApiOperation({
    summary: 'Agents signed in to this workspace (Settings › API keys and agents)',
    description: "The caller's; with `scope=all`, everyone's, for owners and admins. Only connections someone allowed are listed.",
  })
  @ApiQuery({ name: 'scope', required: false, enum: CONNECTION_SCOPES })
  @ApiOkResponse({ type: AgentConnectionDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`scope=all` from a member.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('scope') scope?: string): Promise<AgentConnectionDto[]> {
    if (scope !== undefined && !(CONNECTION_SCOPES as readonly string[]).includes(scope)) throw invalid('scope must be mine or all');
    return this.connections.list(actor, id, (scope as ConnectionScope | undefined) ?? 'mine');
  }

  @Patch(':connectionId')
  @ApiOperation({ summary: "Change a connection's device label or its mode", description: "The caller's own connection only. A mode above the workspace's `maxRunMode` answers 403." })
  @ApiOkResponse({ type: AgentConnectionDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('connectionId') connectionId: string,
    @Body() body: UpdateAgentConnectionDto,
  ): Promise<AgentConnectionDto> {
    return this.connections.update(actor, id, connectionId, body);
  }

  @Delete(':connectionId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Revoke a connection',
    description: "Its person's, or anyone's for owners and admins. Its consent and tokens end at once; the agent signs in again to work here.",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('connectionId') connectionId: string): Promise<void> {
    await this.connections.remove(actor, id, connectionId);
  }
}
