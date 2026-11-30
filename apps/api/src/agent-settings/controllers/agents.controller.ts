import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AgentEntryDto, UpdateAgentDto } from '../dto/agent-settings.dto.js';
import { AgentsService } from '../services/agents.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/agents')
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  @Get()
  @ApiOperation({
    summary: "The workspace's agents",
    description: 'Every agent Otterflo knows: whether this server can start it, why not, whether the workspace turned it on, and its models.',
  })
  @ApiOkResponse({ type: AgentEntryDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<AgentEntryDto[]> {
    return this.agents.list(actor, id);
  }

  @Patch(':agentId')
  @ApiOperation({
    summary: 'Turn an agent on or off for the workspace',
    description: 'Owners and admins. A turned-off agent cannot start; runs already going carry on. For mcp agents it only decides whether pickers offer them.',
  })
  @ApiOkResponse({ type: AgentEntryDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'The built-in agent cannot be turned off.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'It is the default agent: choose another first.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('agentId') agentId: string, @Body() body: UpdateAgentDto): Promise<AgentEntryDto> {
    return this.agents.setEnabled(actor, id, agentId, body.enabled);
  }
}
