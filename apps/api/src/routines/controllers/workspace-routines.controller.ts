import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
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
import { RoutineDto, CreateRoutineDto, ListRoutinesQueryDto } from '../dto/routines.dto.js';
import { RoutinesService } from '../services/routines.service.js';

/** A workspace's routines (contracts/routines.md, "Endpoints"). */
@ApiTags('Routines')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/routines')
export class WorkspaceRoutinesController {
  constructor(private readonly routines: RoutinesService) {}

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
}
