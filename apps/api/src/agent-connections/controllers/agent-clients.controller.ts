import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { AgentClientDto, CreateAgentClientDto } from '../dto/agent-connections.dto.js';
import { AgentClientsService } from '../services/agent-clients.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Connected agents')
@ApiBearerAuth()
@Controller('v1/workspaces/:id/agent-clients')
export class AgentClientsController {
  constructor(private readonly clients: AgentClientsService) {}

  @Post()
  @ApiOperation({
    summary: "The Otterflo app's client for an agent on this device",
    description:
      'Made the first time (`201`), the same one after (`200`): a public OAuth client for the caller, this workspace, the agent and the device, ' +
      'which the agent’s pointer file names. The Otterflo app only, with its desktop session.',
  })
  @ApiCreatedResponse({ type: AgentClientDto })
  @ApiOkResponse({ type: AgentClientDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Not the Otterflo app’s desktop session.' })
  async create(
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id') id: string,
    @Body() body: CreateAgentClientDto,
  ): Promise<AgentClientDto> {
    const { client, created } = await this.clients.create(req, actor, id, body);
    res.status(created ? 201 : 200);
    return client;
  }

  @Get()
  @ApiOperation({ summary: "The app's clients for the caller in this workspace", description: 'With whether each agent has signed in (`state`).' })
  @ApiOkResponse({ type: AgentClientDto, isArray: true })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<AgentClientDto[]> {
    return this.clients.list(actor, id);
  }

  @Delete(':clientId')
  @AllowedWhileSuspended()
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn an agent’s Connect off', description: 'The client goes, and its connections, consents and tokens with it.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('clientId') clientId: string): Promise<void> {
    await this.clients.remove(actor, id, clientId);
  }
}
