import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { ErrorResponse } from '../common/dto.js';
import { StorageAccessService } from './storage-access.service.js';
import { StorageTokenDto } from './tokens.dto.js';

@ApiTags('Storage access')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/storage-token')
export class StorageTokenController {
  constructor(private readonly storageAccess: StorageAccessService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mint a storage access token',
    description:
      'A 10-minute token for the storage service. Owners and admins get every team folder; ' +
      'members get General and their teams.',
  })
  @ApiOkResponse({ type: StorageTokenDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async mint(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<StorageTokenDto> {
    const { token, expiresAt, storageUrl } = await this.storageAccess.issue(actor, id);
    return { token, expiresAt, storageUrl };
  }
}
