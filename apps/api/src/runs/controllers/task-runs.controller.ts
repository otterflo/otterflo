import { Body, Controller, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { TaskWorkspaceQueryDto } from '../../tasks/dto/tasks.dto.js';
import { RunDto } from '../dto/runs.dto.js';
import { MAX_BATCH_TASKS, StartedTaskRunsDto, StartTaskRunDto, StartTaskRunsDto } from '../dto/task-runs.dto.js';
import { TaskRunsService } from '../services/task-runs.service.js';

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

/** Starting several tasks at once (contracts/github.md, "Running several at once"). */
@ApiTags('Tasks')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/task-runs')
export class WorkspaceTaskRunsController {
  constructor(private readonly taskRuns: TaskRunsService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start agents on several tasks',
    description:
      `At most ${MAX_BATCH_TASKS} tasks, with one agent, mode and place. Each run starts exactly as POST /v1/tasks/{taskId}/runs would, ` +
      'one after another; a task already running, or one the caller can\'t run, is skipped with that start\'s own words.',
  })
  @ApiOkResponse({ type: StartedTaskRunsDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: `No tasks, or more than ${MAX_BATCH_TASKS}.` })
  startMany(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: StartTaskRunsDto): Promise<StartedTaskRunsDto> {
    return this.taskRuns.startMany(actor, id, body);
  }
}
