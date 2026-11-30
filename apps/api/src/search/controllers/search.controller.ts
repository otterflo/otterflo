import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { SearchQueryDto, SearchReindexDto, SearchResponseDto } from '../dto/search.dto.js';
import { SearchService } from '../services/search.service.js';

@ApiTags('Search')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('workspaces/:id/search')
  @ApiOperation({
    summary: 'Find files, tasks and chats',
    description:
      'Only what the caller may open is searched: their folders, their teams\' tasks, and the chats they read, without the parts hidden from them. ' +
      'Best match first; nothing says how many results were left out (contracts/search.md).',
  })
  @ApiOkResponse({ type: SearchResponseDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A team the caller is not in.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  find(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: SearchQueryDto): Promise<SearchResponseDto> {
    return this.search.search(actor, id, query);
  }

  @Post('workspaces/:id/search/reindex')
  @HttpCode(202)
  @ApiOperation({ summary: 'Rebuild the search index', description: 'Owners and admins. Reads every file again, in the background.' })
  @ApiAcceptedResponse({ type: SearchReindexDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  async reindex(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SearchReindexDto> {
    await this.search.reindex(actor, id);
    return { status: 'started' };
  }
}
