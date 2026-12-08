import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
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
import { CreateProjectDto, ListProjectsQueryDto, ProjectDto, UpdateProjectDto } from '../dto/projects.dto.js';
import { ProjectsService } from '../services/projects.service.js';

@ApiTags('Projects')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get('workspaces/:id/projects')
  @ApiOperation({ summary: 'Projects, by name', description: 'From the index of project.md files.' })
  @ApiOkResponse({ type: ProjectDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'The caller is not in that team.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListProjectsQueryDto): Promise<ProjectDto[]> {
    return this.projects.list(actor, id, query.teamId);
  }

  @Post('workspaces/:id/projects')
  @ApiOperation({
    summary: 'Create a project',
    description:
      "Creates the folder /<Team>/Projects/<Project>/ with project.md and an empty Tasks/ folder, as the caller, and the team's Projects/ folder when it isn't there yet. An existing folder in Projects/ without a project.md becomes the project. `Tasks` and `Projects`, in any case, are the team's own folders, not project names (400).",
  })
  @ApiCreatedResponse({ type: ProjectDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: "The folder is already a project, or a file has its name or the projects folder's." })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateProjectDto): Promise<ProjectDto> {
    return this.projects.create(actor, id, body);
  }

  @Get('projects/:projectId')
  @ApiOperation({ summary: 'A project' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('projectId') projectId: string): Promise<ProjectDto> {
    return this.projects.get(actor, projectId);
  }

  @Patch('projects/:projectId')
  @ApiOperation({
    summary: 'Change a project',
    description: 'Renaming renames its folder, where it is; not to `Tasks` or `Projects` (400). The rest is saved in project.md.',
  })
  @ApiOkResponse({ type: ProjectDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A folder with the new name exists.' })
  update(@CurrentActor() actor: Actor, @Param('projectId') projectId: string, @Body() body: UpdateProjectDto): Promise<ProjectDto> {
    return this.projects.update(actor, projectId, body);
  }
}
