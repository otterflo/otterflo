import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { PatchRunLocationSettingsDto, RunLocationSettingsDto } from '../dto/run-locations.dto.js';
import { RunLocationSettingsService } from '../services/run-location-settings.service.js';

/** What an admin bounds (contracts/run-locations.md, "What an admin can restrict"). */
@ApiTags('Run locations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/run-locations')
export class RunLocationSettingsController {
  constructor(private readonly settings: RunLocationSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Where runs may go', description: 'Any member.' })
  @ApiOkResponse({ type: RunLocationSettingsDto })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RunLocationSettingsDto> {
    return this.settings.get(actor, id);
  }

  @Patch()
  @ApiOperation({ summary: 'Change where runs may go', description: 'Owners and admins. Runs already going finish.' })
  @ApiOkResponse({ type: RunLocationSettingsDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member.' })
  patch(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PatchRunLocationSettingsDto): Promise<RunLocationSettingsDto> {
    return this.settings.patch(actor, id, body);
  }
}
