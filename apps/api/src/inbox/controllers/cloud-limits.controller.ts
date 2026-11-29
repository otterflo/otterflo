import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { InboxCloudLimitDto, ListCloudLimitsQueryDto, MarkCloudLimitsDoneDto, MarkCloudLimitsDoneResultDto } from '../../cloud/dto/cloud.dto.js';
import { CloudLimitNoticesService } from '../../cloud/services/cloud-limit-notices.service.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';

/**
 * The Inbox's `cloud_limit` items (contracts/product-api.md, "Inbox"): this server reached a plan
 * limit of Otterflo Cloud's. The items are the cloud module's (contracts/cloud-services.md, "The
 * Inbox at a plan limit").
 */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/inbox/cloud-limits')
export class CloudLimitsInboxController {
  constructor(private readonly notices: CloudLimitNoticesService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's plan-limit items, for the Inbox",
    description: 'A plan limit of Otterflo Cloud’s this server reached, while it holds. For owners and admins, and server admins; members get none. Newest first.',
  })
  @ApiOkResponse({ type: InboxCloudLimitDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListCloudLimitsQueryDto): Promise<InboxCloudLimitDto[]> {
    return this.notices.list(actor, id, query);
  }

  @Post('done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark plan-limit items done', description: 'The items named in `noticeIds`, or with `all: true` every one still open. For the caller only, in every workspace.' })
  @ApiOkResponse({ type: MarkCloudLimitsDoneResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Neither `noticeIds` nor `all`.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  markDone(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MarkCloudLimitsDoneDto): Promise<MarkCloudLimitsDoneResultDto> {
    return this.notices.markDone(actor, id, body);
  }
}
