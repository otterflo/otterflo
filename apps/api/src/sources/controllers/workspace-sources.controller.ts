import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateSourceDto, SourceDto } from '../dto/sources.dto.js';
import { SourcesService } from '../services/sources.service.js';

@ApiTags('Data sources')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins/databases')
export class WorkspaceSourcesController {
  constructor(private readonly sources: SourcesService) {}

  @Get()
  @ApiOperation({ summary: 'The data sources you can query', description: 'Those whose team folder you can read, by name. `teamId` keeps one folder’s.' })
  @ApiQuery({ name: 'teamId', required: false })
  @ApiOkResponse({ type: SourceDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('teamId') teamId?: string): Promise<SourceDto[]> {
    return this.sources.list(actor, id, teamId || undefined);
  }

  @Post()
  @ApiOperation({
    summary: 'Connect a data source',
    description: 'Owners and admins. The password is stored encrypted and never returned. The source is untested until POST /v1/plugins/databases/:databaseId/test passes.',
  })
  @ApiCreatedResponse({ type: SourceDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateSourceDto): Promise<SourceDto> {
    return this.sources.create(actor, id, body);
  }
}
