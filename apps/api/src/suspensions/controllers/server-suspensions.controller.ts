import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ListSuspensionsQuery, SuspendWorkspaceDto, SuspensionDto } from '../dto/suspensions.dto.js';
import { SuspensionsService } from '../services/suspensions.service.js';

/** The kill switch for one workspace (contracts/product-api.md, "Suspended workspaces"): server admins only, signed in. */
@ApiTags('Server')
@Controller('v1/server')
export class ServerSuspensionsController {
  constructor(private readonly suspensions: SuspensionsService) {}

  @Get('suspensions')
  @ApiOperation({ summary: 'Suspended workspaces', description: '`status=all` adds the lifted suspensions, the last 200. Newest first.' })
  @ApiOkResponse({ type: SuspensionDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Query() query: ListSuspensionsQuery): Promise<SuspensionDto[]> {
    return this.suspensions.list(actor, query.status ?? 'active');
  }

  @Post('workspaces/:workspace/suspension')
  @ApiOperation({
    summary: 'Suspend a workspace',
    description:
      "By its id or one of its slugs. Stops its runs, ends its sessions, turns its cloud machines off, and refuses new runs, webhooks and invitations until it is resumed. Its data is left alone.",
  })
  @ApiCreatedResponse({ type: SuspensionDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Suspended already.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  suspend(@CurrentActor() actor: Actor, @Param('workspace') workspace: string, @Body() body: SuspendWorkspaceDto): Promise<SuspensionDto> {
    return this.suspensions.suspend(actor, workspace, body.reason);
  }

  @Delete('workspaces/:workspace/suspension')
  @ApiOperation({ summary: 'Resume a suspended workspace', description: 'Nothing it stopped starts again.' })
  @ApiOkResponse({ type: SuspensionDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Not suspended, or no such workspace." })
  resume(@CurrentActor() actor: Actor, @Param('workspace') workspace: string): Promise<SuspensionDto> {
    return this.suspensions.resume(actor, workspace);
  }
}
