import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiProduces, ApiQuery, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { forbidden, rateLimited } from '../../common/lib/errors.js';
import { streamMeEvents } from '../lib/me-events.stream.js';
import { AgentFilesNotifier } from '../services/agent-files-notifier.service.js';
import { MeEventsHub } from '../services/me-events.hub.js';

/** Streams one person may hold open on one instance: the app's, and a few left over from restarts. */
const MAX_STREAMS = 10;

@ApiTags('Agent files')
@ApiBearerAuth()
@Controller('v1')
export class MeEventsController {
  constructor(
    private readonly hub: MeEventsHub,
    private readonly notifier: AgentFilesNotifier,
  ) {}

  @Get('me/events')
  @ApiOperation({
    summary: "Events for the Otterflo app on this person's devices",
    description:
      'Server-sent events for a desktop session (`ofd_`), with a comment every 25 seconds: `agent-files` `{ workspaceId, generation, reasons }` when something that changes your generated files changed (rebuild them), ' +
      '`agent-connections` `{ workspaceId }` and `approval` `{ workspaceId, approvalId }`. The stream starts with `id:` alone, your last event number; reconnect with Last-Event-ID, and a stream that missed events ' +
      'starts with one `agent-files` per workspace, `reasons: ["missed"]` (contracts/agents-anywhere.md, "Keeping them current"). ' +
      "A browser's session opens it with `?only=github` and gets the `github.*` events alone: `github.branch.updated`, `github.changes.updated`, `github.pull.updated` and `github.account.updated` " +
      '(contracts/git-changes.md, "Events"), with nothing replayed after a reconnect: the page reads again.',
  })
  @ApiHeader({ name: 'Last-Event-ID', required: false, description: 'The last `id` the app saw.' })
  @ApiQuery({ name: 'only', required: false, enum: ['github'], description: "`github`: the `github.*` events alone, for a browser's session." })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "Not a desktop session (a browser's without `only=github`), or an API key." })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  async events(@CurrentActor() actor: Actor, @Req() req: Request, @Res() res: Response, @Query('only') only?: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden("These events are for the Otterflo app's sign-in.");
    const github = only === 'github';
    if (!actor.desktop && !github) throw forbidden("These events are for the Otterflo app's sign-in. A browser opens them with ?only=github.");
    if (this.hub.streamsOf(actor.userId) >= MAX_STREAMS) throw rateLimited('Too many event streams are open for you. Close one, then try again.');
    await streamMeEvents({
      req,
      res,
      subscribe: (listener, close) => this.hub.subscribe(actor.userId, listener, close),
      lastId: () => this.hub.lastId(actor.userId),
      // A browser's page reads again when its stream comes back: nothing to replay.
      missed: github
        ? async () => []
        : async () =>
            (await this.notifier.generationsOf(actor.userId)).map(({ workspaceId, generation }) => ({ type: 'agent-files', data: { workspaceId, generation, reasons: ['missed'] } })),
      ...(github ? { only: (type: string) => type.startsWith('github.') } : {}),
    });
  }
}
