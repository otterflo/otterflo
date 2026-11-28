import { Controller, Param, Post } from '@nestjs/common';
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
import { RunDto } from '../../runs/dto/runs.dto.js';
import { FinishInCloudService } from '../services/finish-in-cloud.service.js';

/** "Finish in Otterflo cloud" for a run waiting for its person's Mac (W119; contracts/remote-runners.md). */
@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/runs')
export class FinishInCloudController {
  constructor(private readonly finishInCloud: FinishInCloudService) {}

  @Post(':runId/finish-in-cloud')
  @ApiOperation({
    summary: 'Finish a Mac run in Otterflo cloud',
    description:
      "A run waiting for its person's Mac stops, and a new run of Claude Code carries it on in Otterflo cloud, on the workspace's keys " +
      '(it costs the workspace, not the person\'s plan). Only the person the run works for, signed in. The cloud must be able to run Claude Code: ' +
      'otherwise 400, saying what is missing, and the run keeps waiting.',
  })
  @ApiCreatedResponse({ type: RunDto, description: 'The new run.' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "Otterflo cloud can't run Claude Code here now." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Someone other than the run\'s person, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: "The run isn't waiting for a Mac." })
  finish(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<RunDto> {
    return this.finishInCloud.finish(actor, runId);
  }
}
