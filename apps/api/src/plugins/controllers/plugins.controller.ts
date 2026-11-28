import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { SetPrimaryApiKeyDto } from '../dto/plugins.dto.js';
import { PluginAccountsService } from '../services/plugin-accounts.service.js';
import { PluginEventsService } from '../services/plugin-events.service.js';
import { PluginsListService } from '../services/plugins-list.service.js';
import { PrimaryApiService } from '../services/primaryapi.service.js';

/** The umbrella list, the catalog and the PrimaryAPI link (contracts/plugins.md). */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins')
export class PluginsController {
  constructor(
    private readonly list: PluginsListService,
    private readonly primaryapi: PrimaryApiService,
    private readonly accounts: PluginAccountsService,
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
  @ApiOperation({ summary: 'What can be connected here', description: 'Only providers that can connect today, grouped (W120, W124a).' })
  @ApiOkResponse({ schema: { type: 'object' } })
  catalog(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.list.catalog(actor, id);
  }

  @Get('primaryapi')
  @ApiOperation({ summary: 'The PrimaryAPI link', description: 'Its mode, and on a self-hosted server the key an owner pasted (W124a, W124b). Key details for owners and admins.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  link(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.primaryapi.view(actor, id);
  }

  @Put('primaryapi')
  @ApiOperation({ summary: 'Set the PrimaryAPI key', description: 'Owners, signed in. Checked with PrimaryAPI first; sealed; never returned.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  setKey(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetPrimaryApiKeyDto) {
    return this.primaryapi.setKey(actor, id, body.key);
  }

  @Delete('primaryapi')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove the PrimaryAPI key', description: 'Owners. Accounts through PrimaryAPI become disconnected.' })
  async removeKey(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<void> {
    if (await this.primaryapi.removeKey(actor, id)) await this.accounts.keyRemoved(id);
  }
}
