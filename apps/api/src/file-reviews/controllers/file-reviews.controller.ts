import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { FileReviewDto, ListFileReviewsQueryDto, RecordFileReviewDto } from '../dto/file-reviews.dto.js';
import { FileReviewsService } from '../services/file-reviews.service.js';

@ApiTags('Files')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/file-reviews')
export class FileReviewsController {
  constructor(private readonly reviews: FileReviewsService) {}

  @Get()
  @ApiOperation({ summary: 'What you kept or rewound of changes agents made', description: 'Your own reviews only, newest first.' })
  @ApiOkResponse({ type: FileReviewDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListFileReviewsQueryDto): Promise<FileReviewDto[]> {
    return this.reviews.list(actor, id, query.nodeIds);
  }

  @Put(':nodeId')
  @ApiOperation({
    summary: 'Record Keep or Rewind for a file',
    description: 'Keeps the newest version reviewed: an older version changes nothing, and the same version takes the new decision.',
  })
  @ApiOkResponse({ type: FileReviewDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such file, or you cannot see it.' })
  record(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('nodeId') nodeId: string,
    @Body() body: RecordFileReviewDto,
  ): Promise<FileReviewDto> {
    return this.reviews.record(actor, id, nodeId, body);
  }
}
