import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { parseSince } from '../lib/run-events.js';
import { RunEventsHub } from '../services/run-events.hub.js';
import { streamRunEvents } from '../lib/run-events.stream.js';
import { RunDto } from '../dto/runs.dto.js';
import { HelpersStoppingDto } from '../../swarms/dto/swarms.dto.js';
import { RunsService } from '../services/runs.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/runs')
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly hub: RunEventsHub,
  ) {}

  @Get(':runId')
  @ApiOperation({
    summary: 'A run',
    description:
      "The person a run works for sees it. A task's runs are also seen by owners, admins and anyone who can reach the task's team. " +
      "A chat's runs are seen by everyone who reads the chat, with the parts that used a folder they can't open hidden (contracts/chat-sharing.md): " +
      'the summary and error once the run used such a folder, and changed files in such folders (`changedFiles`, and `fileChanges` with its totals). ' +
      'Owners and admins who don\'t read the chat see that a run exists, with its agent, status and cost (`contentHidden: true`), but not what it says. ' +
      "A task run that used someone's own app account shows its summary and error to that person only (contracts/plugins.md, \"Task runs\").",
  })
  @ApiOkResponse({ type: RunDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<RunDto> {
    return this.runs.get(actor, runId);
  }

  @Get(':runId/events')
  @ApiOperation({
    summary: "A run's events, as server-sent events",
    description:
      'Every stored event after `since`, then new ones as they happen. Each has an `event:` name, an `id:` (its `seq`) ' +
      'and JSON `data:` with `seq`. The stream ends after `run.finished` or `run.failed`. Reconnect with ' +
      '`?since=<last seq>` or the Last-Event-ID header. Events are listed in contracts/agent-runs.md. ' +
      'A card answered or replaced after the run ended comes as it ended, in its `approval.requested` (contracts/plugins.md, "Waiting actions"). ' +
      "In a shared chat, parts that used a folder the reader can't open arrive hidden (contracts/chat-sharing.md, \"Hidden parts\"). " +
      "In a task run, parts drawn from someone's own app account arrive hidden for everyone but that person (contracts/plugins.md, \"Task runs\").",
  })
  @ApiQuery({ name: 'since', required: false, type: Number, description: 'The last `seq` the client has. Default 0.' })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "An owner or admin who doesn't read the run's chat: its events are its content." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async events(
    @CurrentActor() actor: Actor,
    @Param('runId') runId: string,
    @Query('since') since: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const { run, sharedChat, taskRun } = await this.runs.findForActor(actor, runId, 'events');
    const from = parseSince(since ?? req.header('last-event-id'));
    await streamRunEvents({
      req,
      res,
      runId: run.id,
      since: from,
      load: (afterSeq) => this.runs.eventsAfter(run.id, afterSeq),
      isEnded: () => this.runs.hasEnded(run.id),
      hub: this.hub,
      allowed: () => this.runs.canFollow(actor, run.id),
      // A chat run's parts are hidden from each reader as their access says (contracts/chat-sharing.md);
      // a task run's drawn from someone's own account, from everyone but that person (contracts/plugins.md, "Task runs").
      transform: sharedChat || taskRun ? await this.runs.eventsFor(run, actor.userId, from, () => this.runs.findForActor(actor, run.id, 'events')) : undefined,
    });
  }

  @Post(':runId/stop')
  @AllowedWhileSuspended()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Stop a run',
    description:
      "The person the run works for can stop it, and owners and admins can stop any run in the workspace; so can a chat's creator, for its runs. " +
      'Records who stopped it (`run.stopped`); the run then ends with `run.finished`, status `stopped`. ' +
      'Stopping a lead stops the agents it started too, pending ones included: `helpersStopping` says how many (contracts/agent-swarms.md, "Stopping").',
  })
  @ApiAcceptedResponse({ type: HelpersStoppingDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'The caller can see the run (a task run, or a run in a chat shared with them) but may not stop it.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  stop(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<HelpersStoppingDto> {
    return this.runs.stop(actor, runId);
  }
}
