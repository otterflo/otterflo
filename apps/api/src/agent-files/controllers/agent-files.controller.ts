import { Controller, Get, Header, Param, Query, Req, Res } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AgentFilesDto, AgentFilesQueryDto } from '../dto/agent-files.dto.js';
import { AgentFilesService, etagOf } from '../services/agent-files.service.js';

@ApiTags('Agent files')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class AgentFilesController {
  constructor(private readonly agentFiles: AgentFilesService) {}

  @Get('workspaces/:id/agent-files')
  // The files are the person's own: never kept by a proxy.
  @Header('Cache-Control', 'private, no-cache')
  @ApiOperation({
    summary: 'Your generated AGENTS.md and CLAUDE.md',
    description:
      "The read-only files the Otterflo app writes at a workspace folder's or a drive's root, compiled for the signed-in person: " +
      'the header, how the folder works, Your access, the instruction layers and the workspace map, and `.otterflo/MAP.md` when the map does not fit (contracts/agents-anywhere.md, "The generated files"). ' +
      'A desktop session, or a browser session for a preview. `ETag` changes with the generation and the files; `If-None-Match` answers `304`.',
  })
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'The ETag of the files the app has.' })
  @ApiOkResponse({ type: AgentFilesDto })
  @ApiResponse({ status: 304, description: 'The files are the ones the app has.' })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Not a member of the workspace.' })
  async files(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: AgentFilesQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AgentFilesDto | undefined> {
    const answer = await this.agentFiles.forPerson(actor, id, query);
    res.setHeader('ETag', etagOf(answer));
    // Express answers 304 for a matching If-None-Match (req.fresh): no body to send then.
    return req.fresh ? undefined : answer;
  }
}
