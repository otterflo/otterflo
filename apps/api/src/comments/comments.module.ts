import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatsModule } from '../chats/chats.module.js';
import { DesignModule } from '../design/design.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { CommentsController } from './controllers/comments.controller.js';
import { FileCommentsController } from './controllers/file-comments.controller.js';
import { FileComment } from './entities/file-comment.entity.js';
import { CommentRunsService } from './services/comment-runs.service.js';
import { CommentToolsService } from './services/comment-tools.service.js';
import { CommentsService } from './services/comments.service.js';

/**
 * Comments on files and designs (contracts/design.md, "Comments"): REST, the MCP comment tools
 * (CommentToolsService), and agent mentions that start a chat run (ChatsModule, RunsModule).
 */
@Module({
  // DesignModule: a design's activity stream (DesignEventsService), and its files for the checks.
  imports: [TypeOrmModule.forFeature([FileComment]), WorkspacesModule, TokensModule, ChatsModule, RunsModule, DesignModule],
  controllers: [FileCommentsController, CommentsController],
  providers: [CommentsService, CommentRunsService, CommentToolsService],
  // CommentToolsService: the MCP server. CommentsService: the design checks' comment counts.
  exports: [CommentsService, CommentToolsService],
})
export class CommentsModule {}
