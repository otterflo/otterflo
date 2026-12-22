import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ActivityQueryDto, RequestPluginDto } from '../dto/plugins.dto.js';
import { DiscoverService } from '../services/discover.service.js';
import { PluginEventsService } from '../services/plugin-events.service.js';
import { PluginRequestsService } from '../services/plugin-requests.service.js';
import { PluginsHomeService } from '../services/plugins-home.service.js';
import { PluginsListService } from '../services/plugins-list.service.js';

/**
 * The umbrella list and the catalog (contracts/plugins.md), and the Plugins activity's home:
 * Lately, what agents asked for and asking an admin. The server's Otterflo Cloud link is `/v1/server/cloud`.
 */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins')
export class PluginsController {
  constructor(
    private readonly list: PluginsListService,
    private readonly events: PluginEventsService,
    private readonly home: PluginsHomeService,
    private readonly requests: PluginRequestsService,
    private readonly discover: DiscoverService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every plugin the caller can see', description: 'App accounts, GitHub and databases, by group (W120).' })
  @ApiOkResponse({ schema: { type: 'object', properties: { plugins: { type: 'array', items: { type: 'object' } } } } })
  async plugins(@CurrentActor() actor: Actor, @Param('id') id: string) {
    const answer = await this.list.list(actor, id);
    await this.events.syncSoon(id);
    return answer;
  }

  @Get('catalog')
  @ApiOperation({
    summary: 'What can be connected here',
    description:
      'The connect service’s providers this server can connect now (gray, with why, when it can’t), IMAP, GitHub and Postgres (W120, W132), each with how many of its APIs read and change and how many triggers it has, ' +
      'and Discover’s fields: each entry’s marketplace category, tool count, the lookups it can answer instead and its open requests; the categories with counts; Popular (contracts/lookups.md).',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  catalog(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.discover.catalog(actor, id);
  }

  @Get('activity')
  @ApiOperation({
    summary: 'Lately: what agents and people did through plugins',
    description: 'Each plugin the caller sees, with its last 7 days and newest item, and a page of items, newest first: accounts’ actions, runs that read a database, and conversation branches pushed to GitHub (W142).',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  activity(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ActivityQueryDto) {
    return this.home.activity(actor, id, query);
  }

  @Get('asked')
  @ApiOperation({
    summary: 'The plugins agents asked for',
    description: 'Providers runs needed in the last 30 days and the caller has no plugin of: most runs first, each with the newest run the caller can open (W142).',
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  asked(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.home.asked(actor, id);
  }

  @Post('requests')
  @ApiOperation({
    summary: 'Ask an admin to connect a plugin',
    description: 'An Inbox item for the workspace’s owners and admins, with the team folder it is for and why. One open request per person and provider: asking again makes it new.',
  })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  request(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: RequestPluginDto) {
    return this.requests.request(actor, id, body.provider, { teamId: body.teamId ?? null, reason: body.reason ?? null });
  }
}
