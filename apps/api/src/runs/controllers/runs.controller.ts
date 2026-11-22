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
import { RunsService } from '../services/runs.service.js';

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
      "Chat runs stay with their person: owners and admins see that one exists, with its agent, status and cost (`contentHidden: true`), but not what it says.",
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
      '`?since=<last seq>` or the Last-Event-ID header. Events are listed in contracts/agent-runs.md.',
  })
  @ApiQuery({ name: 'since', required: false, type: Number, description: 'The last `seq` the client has. Default 0.' })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "An owner or admin asking for someone else's chat run: its events are its content." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async events(
    @CurrentActor() actor: Actor,
    @Param('runId') runId: string,
    @Query('since') since: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const { run } = await this.runs.findForActor(actor, runId, 'events');
    await streamRunEvents({
      req,
      res,
      runId: run.id,
      since: parseSince(since ?? req.header('last-event-id')),
      load: (afterSeq) => this.runs.eventsAfter(run.id, afterSeq),
      isEnded: () => this.runs.hasEnded(run.id),
      hub: this.hub,
    });
  }

  @Post(':runId/stop')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Stop a run',
    description:
      'The person the run works for can stop it, and owners and admins can stop any run in the workspace. Records who stopped it ' +
      '(`run.stopped`); the run then ends with `run.finished`, status `stopped`.',
  })
  @ApiAcceptedResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: "The caller can see the task's run but may not stop it." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async stop(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<void> {
    await this.runs.stop(actor, runId);
  }
}
