import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { ItemTokenDto, PutShareDto, ShareDto, SharedByMeListDto, SharedWithMeListDto, StopSharingDto } from '../dto/person-shares.dto.js';
import { PersonSharesService } from '../services/person-shares.service.js';

@ApiTags('Files')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id')
export class PersonSharesController {
  constructor(private readonly shares: PersonSharesService) {}

  @Get('shares')
  @ApiOperation({ summary: 'Your shares of private items, by item', description: 'Items of your My files you shared with people. Items no longer there drop out. Signed-in people only.' })
  @ApiQuery({ name: 'nodeId', required: false })
  @ApiOkResponse({ type: SharedByMeListDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  mine(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('nodeId') nodeId?: string): Promise<SharedByMeListDto> {
    return this.shares.mine(actor, id, nodeId);
  }

  @Put('shares')
  @HttpCode(200)
  @ApiOperation({ summary: 'Share a private item with a member', description: 'Shares an item of your My files with another member, to view or edit, or changes their level.' })
  @ApiOkResponse({ type: ShareDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  put(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PutShareDto): Promise<ShareDto> {
    return this.shares.put(actor, id, body);
  }

  @Delete('shares/:shareId')
  @HttpCode(204)
  // Ending access changes no files: it works while the workspace is suspended.
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Revoke a share, or leave it', description: "The item's owner revokes it; the person it is shared with leaves it." })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('shareId') shareId: string): Promise<void> {
    await this.shares.remove(actor, id, shareId);
  }

  @Delete('shares')
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Stop sharing an item with everyone' })
  @ApiQuery({ name: 'nodeId', required: true })
  @ApiOkResponse({ type: StopSharingDto })
  stop(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('nodeId') nodeId: string): Promise<StopSharingDto> {
    return this.shares.stopSharing(actor, id, nodeId ?? '');
  }

  @Get('shared-with-me')
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'What others shared with you', description: 'Items others shared with you from their My files, checked now, newest first. Each is at /Shared with you/<as> for you.' })
  @ApiOkResponse({ type: SharedWithMeListDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  sharedWithMe(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SharedWithMeListDto> {
    return this.shares.sharedWithMe(actor, id);
  }

  @Post('shared-with-me/:shareId/token')
  @HttpCode(200)
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'A storage token for one item shared with you', description: 'Names that item alone, for shares older than the 100 your session token names.' })
  @ApiOkResponse({ type: ItemTokenDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  itemToken(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('shareId') shareId: string): Promise<ItemTokenDto> {
    return this.shares.itemToken(actor, id, shareId);
  }
}
