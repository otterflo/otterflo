import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ListRunsQueryDto, RunDto } from '../dto/runs.dto.js';
import { RunsService } from '../services/runs.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/runs')
export class WorkspaceRunsController {
  constructor(private readonly runs: RunsService) {}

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
}
