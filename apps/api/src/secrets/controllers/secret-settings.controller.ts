import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { SecretSettingsDto, UpdateSecretSettingsDto } from '../dto/secrets.dto.js';
import { SecretSettingsService } from '../services/secret-settings.service.js';

/** Where the workspace's secrets may go beyond Otterflo's sandboxes (contracts/run-locations.md, "Secrets on a server"). */
@ApiTags('Secrets')
@Controller('v1/workspaces/:id/secret-settings')
export class SecretSettingsController {
  constructor(private readonly settings: SecretSettingsService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's secrets settings", description: 'Members read them.' })
  @ApiOkResponse({ type: SecretSettingsDto })
  get(@CurrentActor() actor: Actor, @Param('id') workspaceId: string): Promise<SecretSettingsDto> {
    return this.settings.get(actor, workspaceId);
  }

  @Patch()
  @ApiOperation({ summary: "Change the workspace's secrets settings", description: 'Owners only, signed in.' })
  @ApiOkResponse({ type: SecretSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Body() body: UpdateSecretSettingsDto): Promise<SecretSettingsDto> {
    return this.settings.update(actor, workspaceId, body);
  }
}
