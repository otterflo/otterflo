import { Body, Controller, Delete, HttpCode, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CommentDto, UpdateCommentDto } from '../dto/comments.dto.js';
import { CommentsService } from '../services/comments.service.js';

@ApiTags('Comments')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/comments/:commentId')
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Patch()
  @ApiOperation({
    summary: 'Edit a comment, or resolve or reopen its thread',
    description: 'Authors edit their own comments. Anyone who can see the file resolves and reopens threads, on their first comment.',
  })
  @ApiOkResponse({ type: CommentDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Editing someone else\'s comment.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such comment, or you cannot see its file.' })
  async update(@CurrentActor() actor: Actor, @Param('commentId') commentId: string, @Body() body: UpdateCommentDto): Promise<CommentDto> {
    const workspaceId = await this.comments.workspaceOfComment(actor, commentId);
    return this.comments.update(this.comments.forRequest(actor, workspaceId), commentId, body);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a comment', description: "Authors only. Deleting a thread's first comment deletes its replies." })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: "Deleting someone else's comment." })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such comment, or you cannot see its file.' })
  async remove(@CurrentActor() actor: Actor, @Param('commentId') commentId: string): Promise<void> {
    const workspaceId = await this.comments.workspaceOfComment(actor, commentId);
    await this.comments.remove(this.comments.forRequest(actor, workspaceId), commentId);
  }
}
