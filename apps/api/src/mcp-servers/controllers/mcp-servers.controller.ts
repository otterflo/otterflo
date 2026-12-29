import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ActionsQueryDto } from '../../plugins/dto/plugins.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { AddServerDto, CheckServerDto, ConnectServerDto, ReviewToolsDto, ServerApprovalDto, UpdateServerDto } from '../dto/mcp-servers.dto.js';
import { McpConnectionsService } from '../services/mcp-connections.service.js';
import { McpServersService } from '../services/mcp-servers.service.js';

/** A workspace's custom plugins: remote MCP servers added by their address (contracts: custom plugins). */
@ApiTags('Custom plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/mcp-servers')
export class WorkspaceMcpServersController {
  constructor(private readonly servers: McpServersService) {}

  @Get()
  @ApiOperation({ summary: 'The custom plugins the caller sees', description: '`{ servers }`, each with its tool counts and whether the caller is connected (the Plugins page, the side panel).' })
  @ApiOkResponse({ schema: { type: 'object', properties: { servers: { type: 'array', items: { type: 'object' } } } } })
  list(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.servers.list(actor, id);
  }

  @Post('check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check a server (P21)',
    description: 'Whether it answers as an MCP server, its name, how it signs in, and its tools when it lists them without a sign-in (or with the key given; the key is not kept). 400 for an address on a private network.',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  check(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CheckServerDto) {
    return this.servers.check(actor, id, body);
  }

  @Post()
  @ApiOperation({
    summary: 'Add a custom plugin (P21)',
    description: 'Active, or `pending_approval` when the workspace allows only approved plugins and the caller is a member. A server that signs people in lists its tools at its first sign-in (POST /v1/mcp-servers/:id/connect).',
  })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  add(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: AddServerDto) {
    return this.servers.add(actor, id, body);
  }
}

/** The browser's return from a custom plugin's sign-in, and a sign-in's state. Before the server routes, so `oauth` isn't read as an id. */
@ApiTags('Custom plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/mcp-servers')
export class McpSignInsController {
  constructor(private readonly connections: McpConnectionsService) {}

  /** Public: the state is the only authority, and it is taken once. */
  @Public()
  @Get('oauth/callback')
  @ApiExcludeEndpoint()
  async callback(@Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const next = await this.connections.callback({
      state: text(query.state),
      code: text(query.code),
      error: text(query.error),
      error_description: text(query.error_description),
      iss: text(query.iss),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, next);
  }

  @Get('sign-ins/:signInId')
  @ApiOperation({ summary: 'A sign-in to a custom plugin', description: 'Its person only: pending, used (connected) or failed, and who it signed in as.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  signIn(@CurrentActor() actor: Actor, @Param('signInId') signInId: string) {
    return this.connections.signIn(actor, signInId);
  }
}

/** One custom plugin (P22). */
@ApiTags('Custom plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/mcp-servers/:serverId')
export class McpServersController {
  constructor(private readonly servers: McpServersService) {}

  @Get()
  @ApiOperation({ summary: 'Its page (P22)', description: 'The server, the caller’s connection, how many sign-ins it has, its tools with their state, rule and who sees them, the newest 20 changes of those rules, and what the caller may do.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  get(@CurrentActor() actor: Actor, @Param('serverId') serverId: string) {
    return this.servers.get(actor, serverId);
  }

  @Patch()
  @ApiOperation({ summary: 'Change its name, who uses it, or its tools’ rules', description: 'Owners and admins, its person (only me), or who added it while nobody else signed in. Answers its page.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  update(@CurrentActor() actor: Actor, @Param('serverId') serverId: string, @Body() body: UpdateServerDto) {
    return this.servers.update(actor, serverId, body);
  }

  @Delete()
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Remove it', description: 'Its sign-ins and tools go; cards waiting on it are canceled; its actions stay.' })
  @ApiOkResponse({ schema: { type: 'object', properties: { deleted: { type: 'boolean' } } } })
  remove(@CurrentActor() actor: Actor, @Param('serverId') serverId: string) {
    return this.servers.remove(actor, serverId);
  }

  @Post('connect')
  @ApiOperation({
    summary: 'Sign in to it',
    description: 'OAuth: `url` to open in a new tab (the browser comes back to the API, which keeps the tokens sealed and lists its tools). A key: `{ key }`, checked by listing its tools, then kept sealed. Shared: the team’s one sign-in; otherwise the caller’s own.',
  })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  connect(@CurrentActor() actor: Actor, @Param('serverId') serverId: string, @Body() body: ConnectServerDto) {
    return this.servers.connect(actor, serverId, body);
  }

  @Delete('connection')
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Sign out of it', description: 'The caller’s own sign-in; a shared server’s: owners and admins (or who added it).' })
  @ApiOkResponse({ schema: { type: 'object', properties: { disconnected: { type: 'boolean' } } } })
  disconnect(@CurrentActor() actor: Actor, @Param('serverId') serverId: string) {
    return this.servers.disconnect(actor, serverId);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'List its tools again now', description: 'With every connection. New and changed tools wait for a review. Answers its page.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  refresh(@CurrentActor() actor: Actor, @Param('serverId') serverId: string) {
    return this.servers.refresh(actor, serverId);
  }

  @Post('tools/review')
  @HttpCode(200)
  @ApiOperation({ summary: 'Review its new, changed and suspicious tools', description: 'Owners and admins (its person for only me): each named tool takes its rule and is active. Answers its page.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  review(@CurrentActor() actor: Actor, @Param('serverId') serverId: string, @Body() body: ReviewToolsDto) {
    return this.servers.review(actor, serverId, body);
  }

  @Post('approval')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve or decline a member’s custom plugin', description: 'Owners and admins, when the workspace allows only approved plugins. Answers its page.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  approval(@CurrentActor() actor: Actor, @Param('serverId') serverId: string, @Body() body: ServerApprovalDto) {
    return this.servers.decide(actor, serverId, body.decision);
  }

  @Get('actions')
  @ApiOperation({ summary: 'Recent agent actions', description: 'Newest first. Never the calls’ input or output.' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  actions(@CurrentActor() actor: Actor, @Param('serverId') serverId: string, @Query() query: ActionsQueryDto) {
    return this.servers.actions(actor, serverId, query);
  }
}
