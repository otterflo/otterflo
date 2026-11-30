import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { StorageAccessService, storageTokenLabels } from '../services/storage-access.service.js';
import { StorageTokenDto, StorageTokenRequestDto } from '../dto/tokens.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Storage access')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/storage-token')
export class StorageTokenController {
  constructor(private readonly storageAccess: StorageAccessService) {}

  @Post()
  @AllowedWhileSuspended()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mint a storage access token',
    description:
      'A 10-minute token for the storage service. Owners and admins get every team folder; ' +
      'members get General and their teams. The desktop app (a desktop sign-in session) may label the token with ' +
      '`agent` and `device`, which the storage service records on the changes made with it; anyone else sending them gets 400.',
  })
  @ApiBody({ type: StorageTokenRequestDto, required: false })
  @ApiOkResponse({ type: StorageTokenDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Labels from a session that is not a desktop sign-in, or labels that do not fit.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async mint(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: StorageTokenRequestDto): Promise<StorageTokenDto> {
    const { agent, device } = storageTokenLabels(actor, body);
    const { token, expiresAt, storageUrl } = await this.storageAccess.issue(actor, id, agent, { device });
    return { token, expiresAt, storageUrl };
  }
}
