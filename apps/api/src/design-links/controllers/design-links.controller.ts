import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { type Actor, actorAgent } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { TaskWorkspaceQueryDto } from '../../tasks/dto/tasks.dto.js';
import { LinkDesignDto, LinkedDesignsDto, LinkedTasksDto, NewLinkedDesignDto, NewLinkedDesignResultDto } from '../dto/design-links.dto.js';
import { DesignLinksService } from '../services/design-links.service.js';

/** Task design links (contracts/icons-and-design-links.md, "Task design links"). */
@ApiTags('Tasks')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class DesignLinksController {
  constructor(private readonly links: DesignLinksService) {}

  @Get('tasks/:taskId/designs')
  @ApiOperation({ summary: "A task's linked designs", description: "The ones the caller can see: the front matter's `design:` first, then by link time." })
  @ApiOkResponse({ type: LinkedDesignsDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  designs(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto): Promise<LinkedDesignsDto> {
    return this.links.designs(actor, taskId, query.workspaceId, actorAgent(actor));
  }

  @Post('tasks/:taskId/designs')
  @ApiOperation({ summary: 'Link a design to a task', description: 'Anyone who can change the task, for a design they can see. Linking it again changes nothing.' })
  @ApiCreatedResponse({ type: LinkedDesignsDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "Not a design, or the task's 50 links are used." })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  link(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskWorkspaceQueryDto, @Body() body: LinkDesignDto): Promise<LinkedDesignsDto> {
    return this.links.link({ actor, agent: actorAgent(actor) }, taskId, body.design, query.workspaceId);
  }

  @Post('tasks/:taskId/designs/new')
  @ApiOperation({
    summary: 'Make a design for a task and link it',
    description: "At the root of the task's project folder, or of its team folder without a project; as POST /v1/workspaces/:id/designs makes one.",
  })
  @ApiCreatedResponse({ type: NewLinkedDesignResultDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  createAndLink(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Query() query: TaskWorkspaceQueryDto,
    @Body() body: NewLinkedDesignDto,
  ): Promise<NewLinkedDesignResultDto> {
    return this.links.createAndLink(actor, taskId, { name: body.name, template: body.template ?? null }, query.workspaceId);
  }

  @Delete('tasks/:taskId/designs/:designNodeId')
  @ApiOperation({ summary: 'Unlink a design from a task', description: "For the front matter's `design:`, clears that line. Unlinking one that isn't linked changes nothing." })
  @ApiOkResponse({ type: LinkedDesignsDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  unlink(
    @CurrentActor() actor: Actor,
    @Param('taskId') taskId: string,
    @Param('designNodeId') designNodeId: string,
    @Query() query: TaskWorkspaceQueryDto,
  ): Promise<LinkedDesignsDto> {
    return this.links.unlink({ actor, agent: actorAgent(actor) }, taskId, designNodeId, query.workspaceId);
  }

  @Get('workspaces/:id/designs/:nodeId/tasks')
  @ApiOperation({ summary: 'The tasks linked to a design', description: 'The ones the caller can see, by ID.' })
  @ApiOkResponse({ type: LinkedTasksDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  tasks(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Param('nodeId') nodeId: string): Promise<LinkedTasksDto> {
    return this.links.tasksOf(actor, workspaceId, nodeId);
  }
}
