import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { PlaceDto, PlacesQueryDto, PutRunOrderDto, RunOrderDto } from '../dto/run-locations.dto.js';
import { PlacesService } from '../services/places.service.js';
import { RunLocationSettingsService } from '../services/run-location-settings.service.js';
import { RunOrdersService } from '../services/run-orders.service.js';

/** A person's run order and the places they could send a run to (contracts/run-locations.md, "A person's run order"). */
@ApiTags('Run locations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id')
export class RunOrdersController {
  constructor(
    private readonly orders: RunOrdersService,
    private readonly placesNow: PlacesService,
    private readonly settings: RunLocationSettingsService,
  ) {}

  @Get('run-order/mine')
  @ApiOperation({ summary: 'Your run order', description: 'Where your runs with `where: "auto"` go, in order, each place with its state now. Signed in, never an API key.' })
  @ApiOkResponse({ type: RunOrderDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key or an agent.' })
  mine(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RunOrderDto> {
    return this.orders.mine(actor, id);
  }

  @Put('run-order/mine')
  @ApiOperation({
    summary: 'Set your run order',
    description: 'Your own Macs and servers, Otterflo cloud and the team servers open to you: 1 to 5, no repeats. Fields left out keep what they were.',
  })
  @ApiOkResponse({ type: RunOrderDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "A place that isn't yours or open to you, a kind the workspace turned off, or a repeat." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key or an agent.' })
  put(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PutRunOrderDto): Promise<RunOrderDto> {
    return this.orders.put(actor, id, body);
  }

  @Get('places')
  @ApiOperation({
    summary: 'Where you could send a run',
    description: "Every place you could send an agent's run to, for the picker, each with its state now and who pays there. `agent`: each place's state is for that agent.",
  })
  @ApiOkResponse({ type: PlaceDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key or an agent.' })
  async places(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: PlacesQueryDto): Promise<PlaceDto[]> {
    const asker = await this.orders.askerFor(actor, id);
    return (await this.placesNow.all(asker, await this.settings.of(asker.workspaceId), query.agent ?? null)).places;
  }
}
