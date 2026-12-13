import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { type Actor, actorAgent } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateDesignDto, DesignCreatedDto } from '../dto/designs.dto.js';
import { streamDesignEvents } from '../lib/design-events.stream.js';
import { DesignEventsService } from '../services/design-events.service.js';
import { DesignFilesService, httpError } from '../services/design-files.service.js';
import { DesignIndexService } from '../services/design-index.service.js';

/** Designs (contracts/design.md): making one, and a design's activity stream. */
@ApiTags('Designs')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/designs')
export class DesignsController {
  constructor(
    private readonly designs: DesignFilesService,
    private readonly events: DesignEventsService,
    private readonly index: DesignIndexService,
  ) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Make a design',
    description:
      'Makes the folder `<name>` in the folder, as the caller, with design.json (which makes it a design), the template’s artboards named after ' +
      'them, and index.html soon after (contracts/design.md, "Making a design", "Marked by design.json"). A `.design` ending is dropped. ' +
      'With `kind` `cad` or `pcb` it makes a CAD model or a circuit board instead: design.json and the kind\'s starter files, written as they are, never run.',
  })
  @ApiCreatedResponse({ type: DesignCreatedDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such folder, or the caller can’t see it.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The name is in use, by a design or by a folder or file that isn’t one.' })
  async create(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Body() body: CreateDesignDto): Promise<DesignCreatedDto> {
    const files = await this.designs.forActor(actor, workspaceId, actorAgent(actor) ?? undefined);
    try {
      const made = await files.createDesign({ folder: body.folder, name: body.name, template: body.template ?? null, kind: body.kind ?? 'ui' });
      await this.events.publish(workspaceId, made.design.node.id, {
        type: 'design.changed',
        designNodeId: made.design.node.id,
        nodeIds: [made.design.node.id, made.manifestNode.id, ...made.artboards.map((a) => a.node.id), ...made.files.map((file) => file.node.id)],
        at: new Date().toISOString(),
      });
      // index.html is an HTML design's alone.
      if (made.kind === 'ui') this.index.schedule(workspaceId, made.design.node.id, actor.userId);
      return {
        nodeId: made.design.node.id,
        path: made.design.path,
        kind: made.kind,
        files: made.kind === 'ui' ? [] : ['design.json', ...made.files.map((file) => file.name)],
        artboards: made.artboards.map((a) => ({
          id: a.id,
          name: a.tree.name,
          preset: a.tree.preset,
          width: a.tree.width,
          height: a.tree.height,
          x: a.tree.x,
          y: a.tree.y,
          nodeId: a.node.id,
        })),
      };
    } catch (error) {
      httpError(error);
    }
  }

  @Get(':nodeId/activity')
  @ApiOperation({
    summary: "A design's activity, as server-sent events",
    description:
      'Agents working in the design (`design.activity`), comments (`design.comment`) and `design.changed` when the design tools change its files. ' +
      'Replays the last 2 minutes (at most 20 events), then streams; a heartbeat comment goes every 15 s (contracts/design.md, "Agent activity").',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'A text/event-stream.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such design, or the caller can’t see it.' })
  async activity(@CurrentActor() actor: Actor, @Param('id') workspaceId: string, @Param('nodeId') nodeId: string, @Res() res: Response): Promise<void> {
    const { design } = await this.designs.designForActor(actor, workspaceId, nodeId);
    await streamDesignEvents({
      res,
      subscribe: (listener) => this.events.subscribe(workspaceId, design.node.id, listener),
      recent: () => this.events.recent(workspaceId, design.node.id),
    });
  }
}
