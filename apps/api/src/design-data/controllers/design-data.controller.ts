import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { DesignDataDto, DesignDataRequestDto } from '../dto/design-data.dto.js';
import { DesignDataService } from '../services/design-data.service.js';

@ApiTags('Designs')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/designs/:nodeId/data')
export class DesignDataController {
  constructor(private readonly data: DesignDataService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "A design's live data",
    description:
      "Runs each binding's query with you as the asker, through the same path as query_source: your audience, column check and masks. " +
      '`ok`, `masked` (a column it shows is masked for you), `hidden` (refused for you) or `error`. At most 200 rows. ' +
      'Results are cached per source, query and audience until the binding refreshes; `refresh` runs them again at most once a minute. ' +
      '`viewAs` (owners and admins) previews as a member, each column at the stricter of your access and theirs.',
  })
  @ApiOkResponse({ type: DesignDataDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  resolve(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('nodeId') nodeId: string, @Body() body: DesignDataRequestDto): Promise<DesignDataDto> {
    return this.data.data(actor, id, nodeId, body);
  }
}
