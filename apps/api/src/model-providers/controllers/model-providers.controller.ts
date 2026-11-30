import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateModelProviderDto, ModelProviderDto } from '../dto/model-providers.dto.js';
import { ModelProvidersService } from '../services/model-providers.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/model-providers')
export class ModelProvidersController {
  constructor(private readonly providers: ModelProvidersService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's model providers", description: 'Keys are never returned.' })
  @ApiOkResponse({ type: ModelProviderDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ModelProviderDto[]> {
    return this.providers.list(actor, id);
  }

  @Post()
  @ApiOperation({
    summary: 'Add a model provider',
    description: 'Owners and admins. The key is stored encrypted and is never returned.',
  })
  @ApiCreatedResponse({ type: ModelProviderDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateModelProviderDto): Promise<ModelProviderDto> {
    return this.providers.create(actor, id, body);
  }

  @Delete(':providerId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a model provider', description: 'Owners and admins. Its key is deleted with it.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('providerId') providerId: string): Promise<void> {
    await this.providers.remove(actor, id, providerId);
  }
}
