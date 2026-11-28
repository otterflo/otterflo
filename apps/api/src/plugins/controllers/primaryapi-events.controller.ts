import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { PluginEventsService } from '../services/plugin-events.service.js';

/**
 * PrimaryAPI's signed events (contracts/plugins.md, "Events from PrimaryAPI"). Public: the
 * `PrimaryAPI-Signature` over the raw body is the proof (app.setup.ts reads it raw, at most 256 KB).
 */
@ApiExcludeController()
@Public()
@Controller('v1/plugins/primaryapi/events')
export class PrimaryApiEventsController {
  constructor(private readonly events: PluginEventsService) {}

  @Post()
  @HttpCode(200)
  deployment(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.events.receive(null, req.headers, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  }

  @Post(':hookId')
  @HttpCode(200)
  workspace(@Param('hookId') hookId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.events.receive(hookId, req.headers, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  }
}
