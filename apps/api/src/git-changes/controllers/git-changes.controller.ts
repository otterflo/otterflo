import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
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
import {
  ChangesAnswerDto,
  ChangesQueryDto,
  FileViewedAnswerDto,
  RunChangesDto,
  SetBranchSeenDto,
  SetFileViewedDto,
  TurnUndoAnswerDto,
  UndoFixAnswerDto,
  UndoTurnDto,
} from '../dto/git-changes.dto.js';
import { GitChangesService } from '../services/git-changes.service.js';
import { GitUndosService } from '../services/git-undos.service.js';
import { GitViewsService } from '../services/git-views.service.js';

/** What a run's turns changed, and Undo this turn (contracts/git-changes.md, "REST"). */
@ApiTags('Code changes')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@Controller('v1/runs/:runId')
export class RunChangesController {
  constructor(
    private readonly changes: GitChangesService,
    private readonly undos: GitUndosService,
  ) {}

  @Get('changes')
  @ApiOperation({ summary: "What a run's turns changed", description: 'Who can see the run; only repos whose folder they read. Each turn’s repos with their files (at most 50), the undo and whether the caller may undo.' })
  @ApiOkResponse({ type: RunChangesDto })
  ofRun(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<unknown> {
    return this.changes.ofRun(actor, runId);
  }

  @Post('turns/:turn/undo')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Undo this turn in one repo',
    description:
      "The run's person, signed in. A turn not pushed is dropped from its session's checkout at that session's next run; a pushed one is reversed by a new commit on the branch. History on GitHub is never rewritten. " +
      '409 run_active while the conversation works, already_undone, nothing_to_undo, undo_unavailable (details.reason no_runner or not_kept).',
  })
  @ApiAcceptedResponse({ type: TurnUndoAnswerDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  undo(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Param('turn', ParseIntPipe) turn: number, @Body() body: UndoTurnDto): Promise<unknown> {
    return this.undos.undo(actor, runId, turn, body.mountId);
  }

  @Get('turns/:turn/undo')
  @ApiOperation({ summary: "A turn's undo in one repo", description: 'Who can see the run and read the repo’s folder. `undo` is null before anyone pressed Undo.' })
  @ApiOkResponse({ type: TurnUndoAnswerDto })
  getUndo(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Param('turn', ParseIntPipe) turn: number, @Query('mountId') mountId: string): Promise<unknown> {
    return this.undos.get(actor, runId, turn, mountId ?? '');
  }

  @Post('turns/:turn/undo/fix')
  @HttpCode(201)
  @ApiOperation({ summary: 'Ask Otterflo to fix an undo that met later changes', description: "The run's person, signed in, for an undo in `conflict`: a new run, or the next message of one going." })
  @ApiCreatedResponse({ type: UndoFixAnswerDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  fix(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Param('turn', ParseIntPipe) turn: number, @Body() body: UndoTurnDto): Promise<unknown> {
    return this.undos.fix(actor, runId, turn, body.mountId);
  }
}

/** A conversation's branch in one repo: one turn, its turns, the whole branch, its commits. */
@ApiTags('Code changes')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@Controller('v1')
export class BranchChangesController {
  constructor(private readonly changes: GitChangesService) {}

  @Get('chats/:chatId/branches/:mountId/changes')
  @ApiOperation({
    summary: "A chat's branch's changes",
    description: 'Who can read the chat and the repo’s folder. `scope`: `turn` (with `runId`, `turn`), `turns`, `branch` (default) or `commits` (with `sha` for one); `path`: one file, whole.',
  })
  @ApiOkResponse({ type: ChangesAnswerDto })
  chat(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('mountId') mountId: string, @Query() query: ChangesQueryDto): Promise<unknown> {
    return this.changes.changes(actor, { kind: 'chat', chatId }, mountId, query);
  }

  @Get('tasks/:taskId/branches/:mountId/changes')
  @ApiOperation({ summary: "A task's branch's changes", description: 'Who can see the task and read the repo’s folder. As the chat’s, with `workspaceId`.' })
  @ApiOkResponse({ type: ChangesAnswerDto })
  task(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Param('mountId') mountId: string, @Query() query: ChangesQueryDto): Promise<unknown> {
    return this.changes.changes(actor, { kind: 'task', taskId, workspaceId: query.workspaceId }, mountId, query);
  }
}

/** Viewed and new to you (contracts/git-changes.md, "Viewed and new to you"). */
@ApiTags('Code changes')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@Controller('v1/plugins/repos/:mountId')
export class RepoViewsController {
  constructor(private readonly views: GitViewsService) {}

  @Put('views')
  @ApiOperation({ summary: 'Mark a file of a branch viewed, or not', description: 'Who can read the repo’s folder. Viewed while the file is at `blobSha`; once the branch changes it, it shows unchecked and stale.' })
  @ApiOkResponse({ type: FileViewedAnswerDto })
  setViewed(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Body() body: SetFileViewedDto): Promise<FileViewedAnswerDto> {
    return this.views.setViewed(actor, mountId, body);
  }

  @Put('seen')
  @HttpCode(204)
  @ApiOperation({ summary: 'Say you saw a branch at a head', description: 'Who can read the repo’s folder. What changed after it is "new to you".' })
  @ApiNoContentResponse()
  async setSeen(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Body() body: SetBranchSeenDto): Promise<void> {
    await this.views.setSeen(actor, mountId, body);
  }
}
