import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CommentDto, CommentListDto, CreateCommentDto, ListCommentsQueryDto } from '../dto/comments.dto.js';
import { CommentsService } from '../services/comments.service.js';

@ApiTags('Comments')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/files/:nodeId/comments')
export class FileCommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get()
  @ApiOperation({
    summary: "A file's or design's comment threads",
    description: 'Latest activity first, with the counts of open and resolved threads. Default: open threads.',
  })
  @ApiOkResponse({ type: CommentListDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such file, or you cannot see it.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('nodeId') nodeId: string, @Query() query: ListCommentsQueryDto): Promise<CommentListDto> {
    return this.comments.list(this.comments.forRequest(actor, id), nodeId, query.status ?? 'open');
  }

  @Post()
  @ApiOperation({
    summary: 'Comment on a file or design, or reply',
    description:
      'A pin (anchor) goes on a root comment on a design. Mentioning an agent (<@agent:ID>) starts a chat run for you with that agent, ' +
      'as a chat message naming it would: whatever would stop that message stops the comment.',
  })
  @ApiCreatedResponse({ type: CommentDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An agent mention whose run cannot start, such as one over a cap.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such file, or you cannot see it.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('nodeId') nodeId: string, @Body() body: CreateCommentDto): Promise<CommentDto> {
    return this.comments.create(this.comments.forRequest(actor, id), nodeId, body);
  }
}
