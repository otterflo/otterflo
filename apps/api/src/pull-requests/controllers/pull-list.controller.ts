import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { PullListDto, PullListQueryDto } from '../dto/pull-list.dto.js';
import { PullListService } from '../services/pull-list.service.js';

/** The repo page's pull request list (contracts/github.md, "The repo page"): who can read the mount's folder. */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@ApiBadRequestResponse({ type: ErrorResponse })
@ApiServiceUnavailableResponse({ type: ErrorResponse, description: "GitHub is off, the link is gone or suspended, or GitHub can't be read now." })
@Controller('v1/plugins/repos/:mountId')
export class PullListController {
  constructor(private readonly pulls: PullListService) {}

  @Get('pull-request-list')
  @ApiOperation({
    summary: "A repo's pull requests, a page at a time",
    description: 'Open or closed, by quick view (all, needs your review, yours, from agents, checks failing), author, checks and words, 25 a page, with the counts.',
  })
  @ApiOkResponse({ type: PullListDto })
  list(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Query() query: PullListQueryDto): Promise<PullListDto> {
    return this.pulls.list(actor, mountId, {
      state: query.state ?? 'open',
      view: query.view ?? 'all',
      author: query.author ?? null,
      checks: query.checks ?? null,
      q: query.q ?? '',
      sort: query.sort ?? 'updated',
      cursor: query.cursor ?? null,
    });
  }
}
