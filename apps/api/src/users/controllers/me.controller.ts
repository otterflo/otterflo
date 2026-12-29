import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { DevicesDto } from '../dto/devices.dto.js';
import { AccountSettingsDto, UpdateAccountSettingsDto } from '../dto/settings.dto.js';
import { AccountSettingsService } from '../services/account-settings.service.js';
import { MeDto } from '../dto/me.dto.js';
import { DevicesService } from '../services/devices.service.js';
import { UsersService } from '../services/users.service.js';

@ApiTags('Me')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/me')
export class MeController {
  constructor(
    private readonly users: UsersService,
    private readonly devices: DevicesService,
    private readonly settings: AccountSettingsService,
  ) {}

  @Get('settings')
  @ApiOperation({ summary: 'The signed-in person’s account settings', description: 'Signed-in people only.' })
  @ApiOkResponse({ type: AccountSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key.' })
  getSettings(@CurrentActor() actor: Actor): Promise<AccountSettingsDto> {
    return this.settings.get(actor);
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Change account settings', description: 'Only what is sent changes. `suggestToColleagues`: "Suggest me to colleagues on my domain". `view`: "More detail" in the web app.' })
  @ApiOkResponse({ type: AccountSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key.' })
  updateSettings(@CurrentActor() actor: Actor, @Body() body: UpdateAccountSettingsDto): Promise<AccountSettingsDto> {
    return this.settings.update(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'The signed-in person, their workspaces and the active one' })
  @ApiOkResponse({ type: MeDto })
  async me(@CurrentActor() actor: Actor): Promise<MeDto> {
    return this.users.me(actor);
  }

  @Get('devices')
  @ApiOperation({
    summary: 'Where the signed-in person is signed in',
    description:
      'Their live sessions, one device per browser (user agent), this one first. No tokens, session ids or addresses. ' +
      'Signed-in people only. Sign out the others with Better Auth: POST /api/auth/revoke-other-sessions.',
  })
  @ApiOkResponse({ type: DevicesDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key.' })
  devicesList(@Req() req: Request, @CurrentActor() actor: Actor): Promise<DevicesDto> {
    return this.devices.list(req, actor);
  }
}
