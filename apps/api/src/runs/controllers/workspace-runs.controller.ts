import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ActiveRunDto } from '../dto/active-runs.dto.js';
import { ListRunsQueryDto, RunDto } from '../dto/runs.dto.js';
import { ActiveRunsService } from '../services/active-runs.service.js';
import { RunsService } from '../services/runs.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/runs')
export class WorkspaceRunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly active: ActiveRunsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The workspace's runs",
    description:
      'Newest first. Owners and admins see every run, so they can stop one that runs away. Someone else\'s chat runs come with ' +
      '`contentHidden: true`: their agent, status and cost, but not their summary, files or events. ' +
      'With `startedBy=me`, anyone in the workspace gets the runs they started.',
  })
  @ApiOkResponse({ type: RunDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member asking for more than their own runs (`startedBy=me`).' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListRunsQueryDto): Promise<RunDto[]> {
    return this.runs.list(actor, id, query);
  }

  @Get('active')
  @ApiOperation({
    summary: 'The runs still going that you can open',
    description:
      'Queued, running or waiting runs (a lead waiting for the agents it started included, with `helpers`), newest first, at most 100: your own, runs in chats you read (shared ones included), and task runs ' +
      "you can see (every task run for owners and admins); a routine's runs among them come as `kind: \"routine\"`. Someone else's chat or " +
      'fix run that an owner or admin could only see exists is left out. Each says what it is, what opening it opens, what it does now, ' +
      'where it runs, what it has cost, whether it waits for you and whether you may stop it. Its live events come from `GET /v1/runs/:runId/events`.',
  })
  @ApiOkResponse({ type: ActiveRunDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Not a workspace the caller belongs to.' })
  listActive(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ActiveRunDto[]> {
    return this.active.list(actor, id);
  }
}
