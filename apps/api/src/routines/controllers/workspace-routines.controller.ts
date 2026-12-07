import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  RoutineDto,
  CreateRoutineDto,
  ListRoutinesQueryDto,
  PluginPreviewDto,
  PluginPreviewInputDto,
  PluginTriggerAccountsDto,
  PluginTriggerAccountsQueryDto,
} from '../dto/routines.dto.js';
import { CombineRoutinesDto, CopyGroupDto } from '../dto/routine-lanes.dto.js';
import { RoutineCopiesService } from '../services/routine-copies.service.js';
import { RoutinePluginsService } from '../services/routine-plugins.service.js';
import { RoutinesService } from '../services/routines.service.js';

/** A workspace's routines (contracts/routines.md, "Endpoints"). */
@ApiTags('Routines')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/routines')
export class WorkspaceRoutinesController {
  constructor(
    private readonly routines: RoutinesService,
    private readonly plugins: RoutinePluginsService,
    private readonly copies: RoutineCopiesService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The routines you can see',
    description: 'Those whose folder you can read, by name. `teamId` keeps one team folder’s (its projects’ included); `projectId` one project’s.',
  })
  @ApiOkResponse({ type: RoutineDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListRoutinesQueryDto): Promise<RoutineDto[]> {
    return this.routines.list(actor, id, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Make a routine',
    description:
      'It acts for you: your access, rules, approvals and budgets. A webhook trigger comes with its secret in `webhookSecret`, shown once. ' +
      'At most 100 a workspace.',
  })
  @ApiCreatedResponse({ type: RoutineDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "A folder you can't read, a mode above the workspace's, or a budget above your role's cap." })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The workspace has 100 routines.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateRoutineDto): Promise<RoutineDto> {
    return this.routines.create(actor, id, body);
  }

  @Get('combinable')
  @ApiOperation({
    summary: 'Your routines that differ only by their folder',
    description:
      'Groups of your own routines that are copies of one routine, one per team folder (contracts/routines.md, "Combining copies"): each group can become one routine with a lane per copy.',
  })
  @ApiOkResponse({ type: CopyGroupDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  combinable(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CopyGroupDto[]> {
    return this.copies.combinable(actor, id);
  }

  @Post('combine')
  @ApiOperation({
    summary: 'Combine copies into one routine with lanes',
    description:
      'Makes a routine in `folder` with a lane per copy, and pauses the copies (`combined`) in the same transaction. They are never deleted. ' +
      'The routines must be yours, and copies of each other: the same but for their folder.',
  })
  @ApiCreatedResponse({ type: RoutineDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "They aren't copies of each other (the first difference, in words)." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "One isn't yours, or you can't open `folder`." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The workspace has 100 routines.' })
  combine(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CombineRoutinesDto): Promise<RoutineDto> {
    return this.copies.combine(actor, id, body);
  }

  @Get('plugin-accounts')
  @ApiOperation({
    summary: 'Accounts a plugin trigger can start on (W152)',
    description:
      'The app accounts you see whose provider sends events, each with whether a routine of yours in this folder could start on it (`usable`, and `why` not), its events and W152’s line.',
  })
  @ApiOkResponse({ type: PluginTriggerAccountsDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "A folder you can't read." })
  pluginAccounts(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: PluginTriggerAccountsQueryDto): Promise<PluginTriggerAccountsDto> {
    return this.plugins.pickerAccounts(actor, id, query);
  }

  @Post('plugin-preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'How much a plugin trigger would have matched (W153)',
    description: 'Reads the account’s last 7 days through Otterflo Cloud, as you, and counts what the event and conditions match. Kept 5 minutes. Email only; other kinds answer `supported: false`.',
  })
  @ApiOkResponse({ type: PluginPreviewDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "An account you can't use, or whose reading is Off." })
  @ApiConflictResponse({ type: ErrorResponse, description: 'This server isn’t linked to Otterflo Cloud, or its plugins are off.' })
  pluginPreview(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PluginPreviewInputDto): Promise<PluginPreviewDto> {
    return this.plugins.preview(actor, id, body);
  }
}
