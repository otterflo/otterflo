import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { sendImage } from '../../onboarding/lib/send-image.js';
import { IMAGE_CACHE_SECONDS } from '../lib/card-media.js';
import { CardMediaService } from '../services/card-media.service.js';

@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class CardMediaController {
  constructor(private readonly media: CardMediaService) {}

  @Get('approvals/:approvalId/media')
  @ApiOperation({
    summary: "An image a write card's post shows, fetched by Otterflo",
    description:
      "For a pending write card (W125) with a post that shows an image linked from another site: the API fetches it, so the web app's " +
      'Content-Security-Policy stays strict. Only a URL in that card\'s own posts, only for people who see the card, only PNG, JPEG, GIF or WebP ' +
      '(by their first bytes), at most 5 MB, never from a private address; no cookies or credentials are sent. Kept 5 minutes ' +
      '(contracts/plugins.md, "Images on a card").',
  })
  @ApiQuery({ name: 'url', required: true, type: String, description: "The image's address, exactly as the card's post has it (`plugin.preview.media[].url`, or the same field of `plugin.inputs[]`)." })
  @ApiProduces('image/png', 'image/jpeg', 'image/gif', 'image/webp')
  @ApiOkResponse({ description: 'The image.' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`reason`: `private_address`, `not_image`, `too_large` or `refused`. The card shows the file name instead.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No pending card the caller sees has this image.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'The site could not be reached, answered an error, or took too long.' })
  async image(@CurrentActor() actor: Actor, @Param('approvalId') approvalId: string, @Query('url') url: string | undefined, @Res() res: Response): Promise<void> {
    const image = await this.media.image(actor, approvalId, typeof url === 'string' ? url : undefined);
    sendImage(res, image, `private, max-age=${IMAGE_CACHE_SECONDS}`);
  }
}
