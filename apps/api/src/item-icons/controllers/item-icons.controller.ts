import { Body, Controller, Get, Param, Post, Put, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { sendImage } from '../../onboarding/lib/send-image.js';
import { IconUploadDto, IconUploadsDto, ItemIconsDto, SetIconDto, SetIconResultDto, UploadIconDto } from '../dto/item-icons.dto.js';
import { ItemIconsService } from '../services/item-icons.service.js';

/** Icons for anything (contracts/icons-and-design-links.md, "Item icons"). */
@ApiTags('Icons')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/icons')
export class ItemIconsController {
  constructor(private readonly icons: ItemIconsService) {}

  @Get()
  @ApiOperation({ summary: 'Every icon set on items the caller can see', description: 'By node id: no names or paths.' })
  @ApiOkResponse({ type: ItemIconsDto })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ItemIconsDto> {
    return this.icons.list(actor, id);
  }

  @Get('uploads')
  @ApiOperation({ summary: "The workspace's uploaded icons", description: 'Newest first, at most 48.' })
  @ApiOkResponse({ type: IconUploadsDto })
  uploads(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<IconUploadsDto> {
    return this.icons.uploads(actor, id);
  }

  @Post('uploads')
  @ApiOperation({ summary: 'Upload an icon image', description: 'PNG, JPEG or GIF, at most 5 MB, base64. Never SVG. People only. Kept outside the files.' })
  @ApiCreatedResponse({ type: IconUploadDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key, a run token or a connected agent.' })
  upload(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: UploadIconDto): Promise<IconUploadDto> {
    return this.icons.upload(actor, id, body.mediaType, body.data);
  }

  @Get('uploads/:uploadId')
  @ApiOperation({ summary: 'An uploaded icon image', description: 'Members. Sandboxed; an upload never changes.' })
  @ApiOkResponse({ description: 'The image.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async image(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('uploadId') uploadId: string, @Res() res: Response): Promise<void> {
    sendImage(res, await this.icons.image(actor, id, uploadId), 'private, max-age=86400, immutable');
  }

  @Put(':nodeId')
  @ApiOperation({
    summary: "Set or clear an item's icon",
    description: "Saved in the item's own file (a task, project.md, design.json), on the team for a team folder, else by node id. People only.",
  })
  @ApiOkResponse({ type: SetIconResultDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  set(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('nodeId') nodeId: string,
    @Body() body: SetIconDto,
  ): Promise<SetIconResultDto> {
    return this.icons.set(actor, id, nodeId, body.icon);
  }
}
