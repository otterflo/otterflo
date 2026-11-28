import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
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
import { CreateSecretDto, SecretDto, SecretUseDto, SecretUsesQueryDto, UpdateSecretDto } from '../dto/secrets.dto.js';
import { SecretsService } from '../services/secrets.service.js';

/** Secrets (contracts/secrets.md, "Endpoints"). Values go in and never come back. */
@ApiTags('Secrets')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/secrets')
export class SecretsController {
  constructor(private readonly secrets: SecretsService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's secrets", description: 'Members. Names, scopes and uses; values are never returned.' })
  @ApiOkResponse({ type: SecretDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SecretDto[]> {
    return this.secrets.list(actor, id);
  }

  @Post()
  @ApiOperation({ summary: 'Add a secret', description: 'Owners and admins. The value is stored encrypted and never returned.' })
  @ApiCreatedResponse({ type: SecretDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateSecretDto): Promise<SecretDto> {
    return this.secrets.create(actor, id, body);
  }

  @Patch(':secretId')
  @ApiOperation({ summary: 'Change a secret', description: 'Owners and admins: replace its value, or change where it works and which runs use it.' })
  @ApiOkResponse({ type: SecretDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('secretId') secretId: string, @Body() body: UpdateSecretDto): Promise<SecretDto> {
    return this.secrets.update(actor, id, secretId, body);
  }

  @Delete(':secretId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a secret', description: 'Owners and admins. Its value goes with it; its uses stay in the audit trail.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('secretId') secretId: string): Promise<void> {
    await this.secrets.remove(actor, id, secretId);
  }

  @Get(':secretId/uses')
  @ApiOperation({ summary: 'The runs that got a secret', description: 'Owners and admins. The audit trail, newest first.' })
  @ApiOkResponse({ type: SecretUseDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  uses(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('secretId') secretId: string, @Query() query: SecretUsesQueryDto): Promise<SecretUseDto[]> {
    return this.secrets.uses(actor, id, secretId, query.limit);
  }
}
