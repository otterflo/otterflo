import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { TaskWorkspaceQueryDto } from '../../tasks/dto/tasks.dto.js';
import { CreateRepoMountDto, RepoMountDto, SetWatchDto, TaskBranchDto, UpdateRepoMountDto, WatchDto } from '../dto/github.dto.js';
import { GithubBranchesService } from '../services/github-branches.service.js';
import { RepoMountsService } from '../services/repo-mounts.service.js';
import { RepoReadsService } from '../services/repo-reads.service.js';

/** Repo mounts in a workspace (contracts/github.md, "Repo mounts"). */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins/repos')
export class WorkspaceReposController {
  constructor(
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The repos mounted where you can read', description: 'By path. `teamId` keeps one team folder’s.' })
  @ApiQuery({ name: 'teamId', required: false })
  @ApiOkResponse({ type: RepoMountDto, isArray: true })
  async list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('teamId') teamId?: string): Promise<RepoMountDto[]> {
    return this.reads.withOpenPullRequests(await this.mounts.list(actor, id, typeof teamId === 'string' && teamId ? teamId : undefined));
  }

  @Post()
  @ApiOperation({
    summary: 'Mount a repo',
    description: 'Owners and admins. At a path inside a team folder: never inside or around another repo, never over Otterflo files. Makes the folder.',
  })
  @ApiCreatedResponse({ type: RepoMountDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateRepoMountDto): Promise<RepoMountDto> {
    return this.mounts.create(actor, id, body);
  }
}

@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/plugins/repos')
export class ReposController {
  constructor(
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
  ) {}

  @Get(':mountId')
  @ApiOperation({ summary: 'A repo mount' })
  @ApiOkResponse({ type: RepoMountDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async get(@CurrentActor() actor: Actor, @Param('mountId') mountId: string): Promise<RepoMountDto> {
    return (await this.reads.withOpenPullRequests([await this.mounts.get(actor, mountId)]))[0]!;
  }

  @Patch(':mountId')
  @ApiOperation({ summary: "Set a repo's summary by hand", description: 'Owners and admins. `summary: null` goes back to the automatic summary (contracts/github.md, "Repo info").' })
  @ApiOkResponse({ type: RepoMountDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  async update(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Body() body: UpdateRepoMountDto): Promise<RepoMountDto> {
    return (await this.reads.withOpenPullRequests([await this.mounts.update(actor, mountId, body)]))[0]!;
  }

  @Post(':mountId/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: "Read a repo's info from GitHub again", description: 'Its description, languages, README and automatic summary.' })
  @ApiOkResponse({ type: RepoMountDto })
  async refresh(@CurrentActor() actor: Actor, @Param('mountId') mountId: string): Promise<RepoMountDto> {
    return (await this.reads.withOpenPullRequests([await this.mounts.refresh(actor, mountId)]))[0]!;
  }

  @Delete(':mountId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Unmount a repo', description: 'Owners and admins. Its branches’ links go, and its folder when it is empty; pull requests stay on GitHub.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('mountId') mountId: string): Promise<void> {
    await this.mounts.remove(actor, mountId);
  }
}

@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/tasks')
export class TaskPullRequestsController {
  constructor(
    private readonly reads: RepoReadsService,
    private readonly branches: GithubBranchesService,
  ) {}

  @Get(':taskId/pull-requests')
  @ApiOperation({
    summary: "A task's branches and pull requests",
    description: 'For whoever can see the task, by repo, with commits ahead of the base, the checks on the head and the watch.',
  })
  @ApiOkResponse({ type: TaskBranchDto, isArray: true })
  list(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<TaskBranchDto[]> {
    return this.reads.taskBranches(actor, taskId, query.workspaceId);
  }

  @Put(':taskId/branches/:mountId/watch')
  @ApiOperation({ summary: "Watch a task's pull request, or stop", description: "The task's person (who started its branch, or its latest run), owners and admins." })
  @ApiOkResponse({ type: WatchDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  watch(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Param('mountId') mountId: string,
    @Query() query: TaskWorkspaceQueryDto,
    @Body() body: SetWatchDto,
  ): Promise<WatchDto> {
    return this.branches.watchTask(actor, taskId, mountId, body.on, query.workspaceId);
  }
}
