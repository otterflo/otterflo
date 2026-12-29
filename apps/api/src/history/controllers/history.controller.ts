import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { HistoryDto, HistoryQueryDto } from '../dto/history.dto.js';
import { HistoryService } from '../services/history.service.js';

@ApiTags('Files')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/history')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get()
  @ApiOperation({
    summary: 'History: everything that changed',
    description:
      'Every change in the folders you can open now, by people and by agents, newest first: to files and folders (saves in a row by the same person or run are one change), ' +
      'to repos (one for each turn of an agent) and to routines. An API key does not see Private folders. ' +
      'For the next page, send `nextCursor` as `before` with the same filters.',
  })
  @ApiOkResponse({ type: HistoryDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'A value a parameter does not take, or a `before` that is not a page’s `nextCursor` for the same filters.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'You are not in this workspace, or you cannot open that team folder or any of those folders.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'The storage service did not answer, so nobody could say what you can open.' })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: HistoryQueryDto): Promise<HistoryDto> {
    return this.history.page(actor, id, query);
  }
}
