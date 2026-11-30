import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InboxNewColumnsDto, ListNewColumnsQueryDto, MarkNewColumnsDoneDto, MarkNewColumnsDoneResultDto } from '../../sources/dto/sources.dto.js';
import { SourceNoticesService } from '../../sources/services/source-notices.service.js';

/**
 * The Inbox's `new_columns` items (contracts/product-api.md, "Inbox"): a database's introspection
 * found columns it didn't have. The items are the data sources module's (contracts/data-sources.md,
 * "New columns").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/new-columns')
export class NewColumnsInboxController {
  constructor(private readonly notices: SourceNoticesService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's new-columns items, for the Inbox",
    description: 'Columns a database got since its last introspection, with what each got. For owners and admins; members get none. Newest first.',
  })
  @ApiOkResponse({ type: InboxNewColumnsDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListNewColumnsQueryDto): Promise<InboxNewColumnsDto[]> {
    return this.notices.list(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark new-columns items done', description: 'The items named in `noticeIds`, or with `all: true` every one still open. For the caller only.' })
  @ApiOkResponse({ type: MarkNewColumnsDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `noticeIds` nor `all`.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkNewColumnsDoneDto): Promise<MarkNewColumnsDoneResultDto> {
    return this.notices.markDone(actor, id, body);
  }
}
