import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ListPluginRequestsQueryDto, MarkPluginRequestsDoneDto } from '../dto/plugins.dto.js';
import { PluginRequestsService } from '../services/plugin-requests.service.js';

/**
 * The Inbox's `plugin_request` items (contracts/product-api.md, "Inbox"): members asking the
 * owners and admins to connect a plugin (contracts/plugins.md, "Asking an admin").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/plugin-requests')
export class PluginRequestsInboxController {
  constructor(private readonly requests: PluginRequestsService) {}

  @Get()
  @ApiOperation({ summary: 'Requests to connect a plugin, for the Inbox', description: 'For owners and admins (members get none), newest first: open until the caller marks one done or a plugin of its provider is connected.' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListPluginRequestsQueryDto) {
    return this.requests.inbox(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark requests done', description: 'The items named in `requestIds`, or with `all: true` every one still open, for the caller only.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `requestIds` nor `all`.' })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkPluginRequestsDoneDto) {
    return this.requests.markDone(actor, id, body);
  }
}
