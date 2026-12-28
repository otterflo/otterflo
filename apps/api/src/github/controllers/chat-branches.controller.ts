import { Body, Controller, Get, Param, Post, Put, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ChatBranchDto, OpenChatPullRequestDto, OpenedPullRequestDto, SetWatchDto, WatchDto } from '../dto/github.dto.js';
import { GithubBranchesService } from '../services/github-branches.service.js';

/** A chat's repo work (contracts/github.md, "REST for repo work"): its branches, pull requests and watches. */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@Controller('v1/chats/:chatId')
export class ChatBranchesController {
  constructor(private readonly branches: GithubBranchesService) {}

  @Get('branches')
  @ApiOperation({ summary: "A chat's branches", description: 'Whoever can read the chat. One per repo its runs worked in whose folder you can open, by path, with commits ahead and behind, the pull request and its watch.' })
  @ApiOkResponse({ type: ChatBranchDto, isArray: true })
  list(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatBranchDto[]> {
    return this.branches.chatBranches(actor, chatId);
  }

  @Post('pull-requests')
  @ApiOperation({
    summary: "Open a pull request from a chat's branch",
    description:
      "The chat's person, owners and admins. The title defaults to the chat's title, the body to the latest run's summary and a link to the chat. " +
      'Opened as the App, and watched from then on. 200 with `alreadyOpen` when one is open for the branch already.',
  })
  @ApiCreatedResponse({ type: OpenedPullRequestDto })
  @ApiOkResponse({ type: OpenedPullRequestDto, description: 'One was open already: that one, with `alreadyOpen: true`.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: "The branch isn't on GitHub yet: push it first." })
  async open(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Body() body: OpenChatPullRequestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OpenedPullRequestDto> {
    const opened = await this.branches.openChatPull(actor, chatId, body);
    res.status(opened.status);
    return opened.body;
  }

  @Put('branches/:mountId/watch')
  @ApiOperation({ summary: "Watch a chat's pull request, or stop", description: "The chat's person, owners and admins." })
  @ApiOkResponse({ type: WatchDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  watch(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('mountId') mountId: string, @Body() body: SetWatchDto): Promise<WatchDto> {
    return this.branches.watchChat(actor, chatId, mountId, body.on);
  }
}
