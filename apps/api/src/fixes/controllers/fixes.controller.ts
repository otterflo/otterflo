import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { FixStartedDto, StartFixDto } from '../dto/fixes.dto.js';
import { FixesService } from '../services/fixes.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/fixes')
export class FixesController {
  constructor(private readonly fixes: FixesService) {}

  @Post()
  @ApiOperation({
    summary: 'Fix a broken file with the built-in agent',
    description:
      'Starts a run of the built-in agent (`kind: "fix"`) that repairs one file that reads as broken: a task file or project.md with an `error`, ' +
      "a design.json that won't read, or an artboard whose checks fail. It acts for the caller, in Accept edits, may change only that file, " +
      "and has 2 minutes on the workspace's fast model. Its edit is a version like any agent's, and shows in History; a run that can't fix the file " +
      'changes nothing and says why in its summary.',
  })
  @ApiCreatedResponse({ type: FixStartedDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "The file reads cleanly, or isn't a kind of file Otterflo fixes." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'The caller can not write the file, or the workspace turned fix_file Off.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The caller can not see the file.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A fix is already running on the file. `error.runId` is that run.' })
  start(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: StartFixDto): Promise<FixStartedDto> {
    return this.fixes.start(actor, id, body);
  }
}
