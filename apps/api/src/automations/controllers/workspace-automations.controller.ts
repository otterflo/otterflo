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
import { AutomationDto, CreateAutomationDto, ListAutomationsQueryDto } from '../dto/automations.dto.js';
import { AutomationsService } from '../services/automations.service.js';

/** A workspace's automations (contracts/automations.md, "Endpoints"). */
@ApiTags('Automations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/automations')
export class WorkspaceAutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get()
  @ApiOperation({
    summary: 'The automations you can see',
    description: 'Those whose folder you can read, by name. `teamId` keeps one team folder’s (its projects’ included); `projectId` one project’s.',
  })
  @ApiOkResponse({ type: AutomationDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListAutomationsQueryDto): Promise<AutomationDto[]> {
    return this.automations.list(actor, id, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Make an automation',
    description:
      'It acts for you: your access, rules, approvals and budgets. A webhook trigger comes with its secret in `webhookSecret`, shown once. ' +
      'At most 100 a workspace.',
  })
  @ApiCreatedResponse({ type: AutomationDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "A folder you can't read, a mode above the workspace's, or a budget above your role's cap." })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The workspace has 100 automations.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateAutomationDto): Promise<AutomationDto> {
    return this.automations.create(actor, id, body);
  }
}
