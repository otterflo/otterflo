import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { UiSettingsDto, UpdateUiSettingsDto } from '../dto/ui-settings.dto.js';
import { UiSettingsService } from '../services/ui-settings.service.js';

@ApiTags('Me')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/ui-settings')
export class UiSettingsController {
  constructor(private readonly settings: UiSettingsService) {}

  @Get()
  @ApiOperation({
    summary: 'Your UI settings in a workspace',
    description:
      'The side panel’s section order and collapsed sections, the file + chat layout, and the sections taken out of the menu, defaults filled in. Signed-in people only.',
  })
  @ApiOkResponse({ type: UiSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key or a run token.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<UiSettingsDto> {
    return this.settings.get(actor, id);
  }

  @Patch()
  // A person's own preferences: no files change, so it answers while the workspace is suspended.
  @AllowedWhileSuspended()
  @ApiOperation({
    summary: 'Change your UI settings in a workspace',
    description:
      'Names only what changes: a field given replaces its value whole, `null` puts a field (or a whole group) back to its default. ' +
      'Unknown fields and values that don’t fit answer 400. Answers the whole document after the change.',
  })
  @ApiBody({ type: UpdateUiSettingsDto })
  @ApiOkResponse({ type: UiSettingsDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key or a run token.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  // Checked by lib/ui-settings.ts, which refuses unknown fields at every level with the contract's messages.
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: unknown): Promise<UiSettingsDto> {
    return this.settings.update(actor, id, body);
  }
}
