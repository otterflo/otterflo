import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { WorkspaceMapDto, WorkspaceMapQueryDto } from '../dto/workspace-map.dto.js';
import { WorkspaceMapService } from '../services/workspace-map.service.js';

@ApiTags('Workspace map')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class WorkspaceMapController {
  constructor(private readonly maps: WorkspaceMapService) {}

  @Get('workspaces/:id/map')
  @ApiProduces('application/json', 'text/markdown')
  @ApiOperation({
    summary: "The workspace's layout",
    description:
      'The folders the caller can open, in tree order, each with counts by type, size, last change, owning team, note, key files and mounted databases. ' +
      'A folder the caller can\'t open never appears, not even its name (contracts/workspace-map.md).',
  })
  @ApiOkResponse({ type: WorkspaceMapDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Not a member, or a path that is not a folder the caller can open.' })
  async map(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: WorkspaceMapQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorkspaceMapDto | string> {
    if (query.format === 'markdown') {
      const text = await this.maps.markdown(actor, id, query);
      res.type('text/markdown; charset=utf-8');
      return text;
    }
    return this.maps.answer(actor, id, query);
  }
}
