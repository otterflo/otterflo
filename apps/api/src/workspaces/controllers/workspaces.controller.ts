import { Body, Controller, Get, Param, Patch, Post, Req, Res } from '@nestjs/common';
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
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateWorkspaceDto, UpdateWorkspaceDto, WorkspaceDto } from '../dto/workspaces.dto.js';
import { WorkspacesService } from '../services/workspaces.service.js';

@ApiTags('Workspaces')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a workspace',
    description:
      'Creates the workspace, its storage workspace and the General team folder, and makes it the ' +
      "session's active workspace. Needs a signed-in session (not an API key).",
  })
  @ApiCreatedResponse({ type: WorkspaceDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'The slug breaks the rules or is reserved.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Another workspace has or had the slug.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'The storage service is unavailable.' })
  create(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CurrentActor() actor: Actor,
    @Body() body: CreateWorkspaceDto,
  ): Promise<WorkspaceDto> {
    return this.workspaces.create(req, res, actor, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A workspace the caller belongs to' })
  @ApiOkResponse({ type: WorkspaceDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkspaceDto> {
    return this.workspaces.get(actor, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Rename a workspace or change its slug',
    description:
      "Owners and admins. The old slug stays the workspace's: it keeps opening the workspace, no other workspace can take it, " +
      'and the workspace can take it back (contracts/product-api.md, "Workspace addresses").',
  })
  @ApiOkResponse({ type: WorkspaceDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'The slug breaks the rules or is reserved.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Another workspace has or had the slug.' })
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: UpdateWorkspaceDto): Promise<WorkspaceDto> {
    return this.workspaces.update(actor, id, body);
  }
}
