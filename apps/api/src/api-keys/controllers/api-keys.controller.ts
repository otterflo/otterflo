import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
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
import { invalid } from '../../common/lib/errors.js';
import { API_KEY_SCOPES, ApiKeyDto, type ApiKeyScope, CreateApiKeyDto, CreatedApiKeyDto } from '../dto/api-keys.dto.js';
import { ApiKeysService } from '../services/api-keys.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('API keys')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's API keys for this workspace (no secrets)",
    description: "With `scope=all`, owners and admins get everyone's keys in the workspace. Members get 403 for it.",
  })
  @ApiQuery({ name: 'scope', required: false, enum: API_KEY_SCOPES, description: '`mine` (the default) or `all`.' })
  @ApiOkResponse({ type: ApiKeyDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`scope=all` from a member.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('scope') scope?: string): Promise<ApiKeyDto[]> {
    if (scope !== undefined && !(API_KEY_SCOPES as readonly string[]).includes(scope)) throw invalid('scope must be mine or all');
    return this.keys.list(actor, id, (scope as ApiKeyScope | undefined) ?? 'mine');
  }

  @Post()
  @ApiOperation({
    summary: 'Create an API key',
    description: 'For MCP clients and scripts. It acts as the caller in this workspace. The key is shown once.',
  })
  @ApiCreatedResponse({ type: CreatedApiKeyDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateApiKeyDto): Promise<CreatedApiKeyDto> {
    return this.keys.create(actor, id, body.name);
  }

  @Delete(':keyId')
  @AllowedWhileSuspended()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete an API key',
    description: "Requests with it fail at once. Members delete their own keys; owners and admins, anyone's in the workspace.",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('keyId') keyId: string): Promise<void> {
    await this.keys.remove(actor, id, keyId);
  }
}
