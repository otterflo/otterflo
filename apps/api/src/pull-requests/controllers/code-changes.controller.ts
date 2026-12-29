import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CodeChangesDto, CodeChangesQueryDto } from '../dto/code-changes.dto.js';
import { CodeChangesService } from '../services/code-changes.service.js';

/** The changes across a workspace's repos (contracts/github.md, "Changes across repos"): any member, for the folders they can open. */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@ApiBadRequestResponse({ type: ErrorResponse })
@Controller('v1/workspaces/:id/code-changes')
export class CodeChangesController {
  constructor(private readonly changes: CodeChangesService) {}

  @Get()
  @ApiOperation({
    summary: "The changes across the workspace's repos",
    description:
      "Open: every open pull request in the repos of the folders the caller can open, and the branches without one of the chats and tasks they can open. Merged: the merged changes made in Otterflo. Newest first, with both counts, and the repos GitHub couldn't be asked about.",
  })
  @ApiOkResponse({ type: CodeChangesDto })
  list(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Query() query: CodeChangesQueryDto): Promise<CodeChangesDto> {
    return this.changes.list(actor, workspaceId, { state: query.state ?? 'open', mountId: query.mountId?.toLowerCase() ?? null, limit: query.limit ?? 25, cursor: query.cursor ?? null });
  }
}
