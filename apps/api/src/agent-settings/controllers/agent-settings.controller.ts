import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { AgentSettingsDto, UpdateAgentSettingsDto } from '../dto/agent-settings.dto.js';
import { AgentSettingsService } from '../services/agent-settings.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/agent-settings')
export class AgentSettingsController {
  constructor(private readonly settings: AgentSettingsService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's agent defaults", description: 'The default agent, model and budget, and the agents a run can use.' })
  @ApiOkResponse({ type: AgentSettingsDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<AgentSettingsDto> {
    return this.settings.get(actor, id);
  }

  @Patch()
  @ApiOperation({ summary: "Change the workspace's agent defaults", description: 'Owners and admins. Send null to go back to the built-in default.' })
  @ApiOkResponse({ type: AgentSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: UpdateAgentSettingsDto): Promise<AgentSettingsDto> {
    return this.settings.update(actor, id, body);
  }
}
