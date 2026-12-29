import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiProduces, ApiQuery, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { forbidden, rateLimited } from '../../common/lib/errors.js';
import { streamMeEvents } from '../lib/me-events.stream.js';
import { carries, kindsOf } from '../lib/stream-kinds.js';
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
      "A browser's session names what it wants with `only`: `github` for `github.branch.updated`, `github.changes.updated`, `github.pull.updated` and `github.account.updated` " +
      '(contracts/git-changes.md, "Events"), `chats` for `chat.messages.updated` `{ workspaceId, chatId }`, when someone wrote in a chat you share with other people or took a message back ' +
      "(read its messages again; at most once a second for a chat), or both: `?only=github,chats`. Nothing is replayed after a reconnect: the page reads again. The app's own stream leaves the chats' events out.",
  })
  @ApiHeader({ name: 'Last-Event-ID', required: false, description: 'The last `id` the app saw.' })
  @ApiQuery({ name: 'only', required: false, type: String, example: 'github,chats', description: '`github` (the `github.*` events), `chats` (`chat.messages.updated`), or both with a comma between: these events alone.' })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "A browser's session without `only`, an `only` that names anything else, or an API key." })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  async events(@CurrentActor() actor: Actor, @Req() req: Request, @Res() res: Response, @Query('only') only?: unknown): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden("These events are for the Otterflo app's sign-in.");
    const kinds = kindsOf(only);
    if (only && !kinds) throw forbidden('`only` takes github, chats, or both with a comma between: ?only=github,chats.');
    if (!actor.desktop && !kinds) throw forbidden("These events are for the Otterflo app's sign-in. A browser says which it wants: ?only=github,chats.");
    if (this.hub.streamsOf(actor.userId) >= MAX_STREAMS) throw rateLimited('Too many event streams are open for you. Close one, then try again.');
    await streamMeEvents({
      req,
      res,
      subscribe: (listener, close) => this.hub.subscribe(actor.userId, listener, close),
      lastId: () => this.hub.lastId(actor.userId),
      // A page reads again when its stream comes back: nothing to replay.
      missed: kinds
        ? async () => []
        : async () =>
            (await this.notifier.generationsOf(actor.userId)).map(({ workspaceId, generation }) => ({ type: 'agent-files', data: { workspaceId, generation, reasons: ['missed'] } })),
      only: carries(kinds),
    });
  }
}
