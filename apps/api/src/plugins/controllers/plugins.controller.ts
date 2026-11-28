import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { PluginEventsService } from '../services/plugin-events.service.js';
import { PluginsListService } from '../services/plugins-list.service.js';

/** The umbrella list and the catalog (contracts/plugins.md). The server's Otterflo Cloud link is `/v1/server/cloud`. */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins')
export class PluginsController {
  constructor(
    private readonly list: PluginsListService,
    private readonly events: PluginEventsService,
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
  @ApiOperation({ summary: 'What can be connected here', description: 'The connect service’s providers this server can connect now (gray, with why, when it can’t), IMAP, GitHub and Postgres (W120, W132).' })
  @ApiOkResponse({ schema: { type: 'object' } })
  catalog(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.list.catalog(actor, id);
  }
}
