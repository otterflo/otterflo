import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  AudienceDto,
  PatchRulesDto,
  PutAudiencesDto,
  QueryResultDto,
  QuerySourceDto,
  SourceDto,
  SourceTestDto,
  UpdateSourceDto,
} from '../dto/sources.dto.js';
import { SourcesService } from '../services/sources.service.js';

/** One database plugin (contracts/data-sources.md, "REST"). */
@ApiTags('Data sources')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/plugins/databases/:databaseId')
export class SourcesController {
  constructor(private readonly sources: SourcesService) {}

  @Get()
  @ApiOperation({ summary: 'A data source', description: 'For those who can read its folder. Its connection, for owners and admins.' })
  @ApiOkResponse({ type: SourceDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string): Promise<SourceDto> {
    return this.sources.get(actor, databaseId);
  }

  @Patch()
  @ApiOperation({ summary: 'Change a data source', description: 'Owners and admins. A new connection, schema or enforcement sets it back to untested.' })
  @ApiOkResponse({ type: SourceDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string, @Body() body: UpdateSourceDto): Promise<SourceDto> {
    return this.sources.update(actor, databaseId, body);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a data source', description: 'Owners and admins. Its password goes with it.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string): Promise<void> {
    await this.sources.remove(actor, databaseId);
  }

  @Post('test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Test the connection',
    description: 'Owners and admins. A runner connects, checks the role can only read, and reads the schemas. Sets the status.',
  })
  @ApiOkResponse({ type: SourceTestDto })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  test(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string): Promise<SourceTestDto> {
    return this.sources.test(actor, databaseId);
  }

  @Get('schema')
  @ApiOperation({ summary: 'Its tables, as your audience sees them', description: 'Hidden columns, and tables with none left, are left out.' })
  schema(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string) {
    return this.sources.schema(actor, databaseId);
  }

  @Get('rules')
  @ApiOperation({ summary: 'Its column rules', description: 'Owners and admins: every column, each audience’s level, its mask and a suggestion.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  rules(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string) {
    return this.sources.rules(actor, databaseId);
  }

  @Put('audiences')
  @ApiOperation({ summary: 'Set its audiences', description: 'Owners and admins. Most permissive first. Replaces the list.' })
  @ApiOkResponse({ type: AudienceDto, isArray: true })
  putAudiences(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string, @Body() body: PutAudiencesDto): Promise<AudienceDto[]> {
    return this.sources.putAudiences(actor, databaseId, body);
  }

  @Patch('rules')
  @ApiOperation({ summary: 'Change column rules', description: 'Owners and admins. Merges: what an entry leaves out stays.' })
  patchRules(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string, @Body() body: PatchRulesDto) {
    return this.sources.patchRules(actor, databaseId, body);
  }

  @Get('setup-script')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('text/plain')
  @ApiOperation({
    summary: 'The database setup script',
    description: 'Owners and admins. SQL that makes the read-only login role, and a role and masked views for each audience (masking layer (a)).',
  })
  @ApiConflictResponse({ type: ErrorResponse })
  setupScript(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string): Promise<string> {
    return this.sources.setupScriptFor(actor, databaseId);
  }

  @Post('query')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run a read-only query',
    description: 'For those who can read its folder, as their audience. One SELECT; masked columns come back masked.',
  })
  @ApiOkResponse({ type: QueryResultDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  query(@CurrentActor() actor: Actor, @Param('databaseId') databaseId: string, @Body() body: QuerySourceDto): Promise<QueryResultDto> {
    return this.sources.query(actor, databaseId, body);
  }
}
