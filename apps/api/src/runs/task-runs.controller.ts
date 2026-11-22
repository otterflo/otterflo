import { Body, Controller, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { ErrorResponse } from '../common/dto.js';
import { TaskWorkspaceQueryDto } from '../tasks/tasks.dto.js';
import { RunDto } from './runs.dto.js';
import { StartTaskRunDto } from './task-runs.dto.js';
import { TaskRunsService } from './task-runs.service.js';

@ApiTags('Tasks')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/tasks')
export class TaskRunsController {
  constructor(private readonly taskRuns: TaskRunsService) {}

  @Post(':taskId/runs')
  @ApiOperation({
    summary: 'Start an agent on a task',
    description:
      'Starts a run with `kind: "task"`. The task moves to In progress, recorded as "<agent> for <person>", and to In review ' +
      'when the run finishes. Follow the run with GET /v1/runs/{runId}/events. One run at a time per task.',
  })
  @ApiCreatedResponse({ type: RunDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "An unknown agent, one that isn't available yet, or a task file with a problem." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A run is already working on the task. `error.runId` names it.' })
  start(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Query() query: TaskWorkspaceQueryDto,
    @Body() body: StartTaskRunDto,
  ): Promise<RunDto> {
    return this.taskRuns.start(actor, taskId, body, query.workspaceId);
  }
}
