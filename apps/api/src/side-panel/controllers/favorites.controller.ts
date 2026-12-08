import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { FavoriteDto, FavoritesDto, MoveFavoriteDto, StarFavoriteDto } from '../dto/favorites.dto.js';
import { FavoritesService } from '../services/favorites.service.js';

@ApiTags('Me')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key or a run token.' })
@Controller('v1/workspaces/:id/favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @ApiOperation({
    summary: 'Your favorites in a workspace',
    description:
      'In your order, only the items you can open now: one you can no longer open is removed for good. ' +
      'When the storage service doesn’t answer, files and folders show as last seen.',
  })
  @ApiOkResponse({ type: FavoritesDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FavoritesDto> {
    return this.favorites.list(actor, id);
  }

  @Post()
  @AllowedWhileSuspended()
  @ApiOperation({
    summary: 'Star an item',
    description: '`kind`: `node` (a file, folder, project, task or design), `chat` or `routine`. Added at the end; already starred answers 200 with it, where it is. At most 200.',
  })
  @ApiBody({ type: StarFavoriteDto })
  @ApiCreatedResponse({ type: FavoriteDto })
  @ApiOkResponse({ type: FavoriteDto, description: 'Already starred.' })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Nothing you can open has that id.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'The storage service didn’t answer.' })
  async star(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<FavoriteDto> {
    const { favorite, created } = await this.favorites.star(actor, id, body);
    res.status(created ? 201 : 200);
    return favorite;
  }

  @Delete(':kind/:itemId')
  @HttpCode(204)
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Unstar an item', description: '204 whether or not it was starred.' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  unstar(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('kind') kind: string, @Param('itemId') itemId: string): Promise<void> {
    return this.favorites.unstar(actor, id, kind, itemId);
  }

  @Post(':kind/:itemId/move')
  @HttpCode(200)
  @AllowedWhileSuspended()
  @ApiOperation({ summary: 'Move a favorite', description: 'Just before `before`, or to the end when it is null. Answers the list after the move.' })
  @ApiBody({ type: MoveFavoriteDto })
  @ApiOkResponse({ type: FavoritesDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The item, or `before`, isn’t one of your favorites.' })
  move(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('kind') kind: string,
    @Param('itemId') itemId: string,
    @Body() body: unknown,
  ): Promise<FavoritesDto> {
    return this.favorites.move(actor, id, kind, itemId, body);
  }
}
