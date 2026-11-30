import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiAcceptedResponse,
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
  ActivityItemDto,
  CheckTaskDto,
  CheckTaskResultDto,
  CommentDto,
  CreateCommentDto,
  CreateTaskDto,
  ListTasksQueryDto,
  ReindexDto,
  RepairTaskDto,
  TaskDto,
  TaskSummaryDto,
  TaskWorkspaceQueryDto,
  UpdateTaskDto,
} from '../dto/tasks.dto.js';
import { TasksService } from '../services/tasks.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Tasks')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('workspaces/:id/tasks')
  @ApiOperation({
    summary: 'Tasks, from the index',
    description: 'Sorted by status column, then rank. Files that do not parse are listed with `error` set.',
  })
  @ApiOkResponse({ type: TaskSummaryDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'The caller is not in that team.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListTasksQueryDto): Promise<TaskSummaryDto[]> {
    return this.tasks.list(actor, id, query);
  }

  @Post('workspaces/:id/tasks')
  @ApiOperation({
    summary: 'Create a task',
    description:
      "Gives it the team's next ID (MKT-12) and writes tasks/MKT-12 <Title>.md in the project's folder, or in the team folder without a project.",
  })
  @ApiCreatedResponse({ type: TaskDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateTaskDto): Promise<TaskDto> {
    return this.tasks.create({ actor }, id, body);
  }

  @Post('workspaces/:id/tasks/reindex')
  @HttpCode(202)
  @ApiOperation({ summary: 'Rebuild the task index from the files', description: 'Owners and admins. Runs in the background.' })
  @ApiAcceptedResponse({ type: ReindexDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  async reindex(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ReindexDto> {
    await this.tasks.reindex(actor, id);
    return { status: 'started' };
  }

  @Post('workspaces/:id/tasks/repair')
  @HttpCode(200)
  @ApiOperation({
    summary: "Repair a task file that doesn't read cleanly",
    description:
      'Rewrites the file as the person (a new version): the front matter is rebuilt from the fields as the board shows them ' +
      '(what reads now, else the last good read, else defaults), and the rest of the file is kept. A file with no ID gets the ' +
      "team's next one. A file that reads cleanly is rewritten only when it was `recovered`.",
  })
  @ApiOkResponse({ type: TaskDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'The file is not in a tasks/ folder.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'The caller can not write the folder.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The caller can not see the file.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The file changed after `baseVersion`. `error.current` is the current task.' })
  repair(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: RepairTaskDto): Promise<TaskDto> {
    return this.tasks.repair({ actor }, id, body);
  }

  @Post('workspaces/:id/tasks/check')
  @AllowedWhileSuspended()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check a task file before saving it',
    description: 'Reads `text` as the index would read a file at `path`, and saves nothing. Any member of the workspace.',
  })
  @ApiOkResponse({ type: CheckTaskResultDto })
  check(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CheckTaskDto): Promise<CheckTaskResultDto> {
    return this.tasks.check(actor, id, body);
  }

  @Get('tasks/:taskId')
  @ApiOperation({ summary: 'A task, read from its file', description: '`taskId` is the readable ID, such as MKT-12.' })
  @ApiOkResponse({ type: TaskDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<TaskDto> {
    return this.tasks.get(actor, taskId, query.workspaceId);
  }

  @Patch('tasks/:taskId')
  @ApiOperation({
    summary: 'Change a task',
    description:
      'Rewrites the task file as a new version. Send the version you read as `baseVersion`: if the file changed since, the answer is 409 with the current task in `error.current`.',
  })
  @ApiOkResponse({ type: TaskDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The file changed after `baseVersion`. `error.current` is the current task.' })
  update(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Query() query: TaskWorkspaceQueryDto,
    @Body() body: UpdateTaskDto,
  ): Promise<TaskDto> {
    return this.tasks.update({ actor }, taskId, body, query.workspaceId);
  }

  @Post('tasks/:taskId/comments')
  @ApiOperation({ summary: 'Comment on a task', description: 'Comments live in the API, not in the file.' })
  @ApiCreatedResponse({ type: CommentDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  comment(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Query() query: TaskWorkspaceQueryDto,
    @Body() body: CreateCommentDto,
  ): Promise<CommentDto> {
    return this.tasks.addComment({ actor }, taskId, body.content, query.workspaceId);
  }

  @Get('tasks/:taskId/activity')
  @ApiOperation({ summary: "A task's comments and file versions, oldest first", description: 'Versions say what changed.' })
  @ApiOkResponse({ type: ActivityItemDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  activity(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<ActivityItemDto[]> {
    return this.tasks.activity(actor, taskId, query.workspaceId);
  }
}
