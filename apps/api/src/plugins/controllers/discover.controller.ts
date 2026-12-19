import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AppPageQueryDto } from '../dto/plugins.dto.js';
import { DiscoverService } from '../services/discover.service.js';
import { PluginRequestsService } from '../services/plugin-requests.service.js';

const OBJECT = { schema: { type: 'object' } } as const;

/**
 * Discover (contracts/lookups.md, "5. Discover"): an app's page, the Connected tab, Remind, and
 * declining a request. The catalog itself is `GET …/plugins/catalog` (PluginsController).
 */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins')
export class DiscoverController {
  constructor(
    private readonly discover: DiscoverService,
    private readonly requests: PluginRequestsService,
  ) {}

  @Get('catalog/:provider')
  @ApiOperation({
    summary: "An app's page",
    description: 'What agents can do with it (reads and changes, each with its default rule), how people connect, the lookups it can answer instead, open requests, and what of it is connected (P13). Members.',
  })
  @ApiOkResponse(OBJECT)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The catalog doesn’t list the provider.' })
  app(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('provider') provider: string, @Query() query: AppPageQueryDto) {
    return this.discover.appPage(actor, id, provider, query.apis === 'all');
  }

  @Get('connected')
  @ApiOperation({
    summary: 'What the team has connected',
    description: 'One row per provider the caller can see: who signs in, the team folders, this week’s calls and its status (P15).',
  })
  @ApiOkResponse(OBJECT)
  connected(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.discover.connected(actor, id);
  }

  @Post('providers/:provider/remind')
  @HttpCode(200)
  @ApiOperation({ summary: 'Remind people to sign in again', description: 'A nudge for each member whose own account of the provider needs a reconnect. Owners and admins, signed in.' })
  @ApiOkResponse({ schema: { type: 'object', properties: { reminded: { type: 'integer' } } } })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: 'The provider was reminded in the last 24 hours.' })
  remind(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('provider') provider: string) {
    return this.discover.remind(actor, id, provider);
  }

  @Post('requests/:requestId/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline a request to connect a plugin', description: 'It is no longer open for anyone; the person sees Declined on the app page. Owners and admins.' })
  @ApiOkResponse(OBJECT)
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  decline(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string) {
    return this.requests.decline(actor, id, requestId);
  }
}
