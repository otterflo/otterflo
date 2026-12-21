import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { SetPolicyAppDto, SetPolicyModeDto } from '../dto/plugin-policy.dto.js';
import { PluginPolicyService } from '../services/plugin-policy.service.js';

const OBJECT = { schema: { type: 'object' } } as const;

/** A workspace's plugin policy (contracts/plugins.md, "Workspace policy"). Owners and admins change it. */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugin-policy')
export class PluginPolicyController {
  constructor(private readonly policy: PluginPolicyService) {}

  @Get()
  @ApiOperation({
    summary: 'The workspace’s plugin policy',
    description: 'Any plugin or only approved ones, local MCP servers, the apps in use or with a policy (allowed, tools’ locks and floors, accounts, teams), and requests to allow an app. Members get the mode and `allowLocal` only.',
  })
  @ApiOkResponse(OBJECT)
  get(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.policy.view(actor, id);
  }

  @Put('mode')
  @ApiOperation({ summary: 'Any plugin or only approved ones', description: 'Switching to `approved` keeps every app in use allowed. Owners and admins, signed in. Answers the whole policy.' })
  @ApiOkResponse(OBJECT)
  @ApiForbiddenResponse({ type: ErrorResponse })
  mode(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetPolicyModeDto) {
    return this.policy.setMode(actor, id, body);
  }

  @Put('apps/:key')
  @ApiOperation({ summary: 'An app’s policy', description: 'Whether teams can use it, and its tools’ locks and floors. Key: a provider id, or `mcp:<serverId>`. Owners and admins, signed in.' })
  @ApiOkResponse(OBJECT)
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  app(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('key') key: string, @Body() body: SetPolicyAppDto) {
    return this.policy.setApp(actor, id, key, body);
  }

  @Post('requests/:requestId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve a request to allow an app', description: 'The app it asks for is allowed; the request stays in the Inbox until the app is connected. Owners and admins, signed in.' })
  @ApiOkResponse(OBJECT)
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  approve(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string) {
    return this.policy.approveRequest(actor, id, requestId);
  }
}
