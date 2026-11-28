import { Controller, Delete, Get, HttpCode, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiExcludeEndpoint, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { notFound } from '../../common/lib/errors.js';
import { ConnectFlowsService } from '../services/connect-flows.service.js';

/** Connect flows (contracts/plugins.md, "Connecting an account"), and the browser's return from PrimaryAPI. */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/plugins')
export class ConnectFlowsController {
  constructor(private readonly flows: ConnectFlowsService) {}

  @Get('connect-flows/:flowId')
  @ApiOperation({ summary: 'A connect flow', description: 'Its person only. The dialog polls it while it waits (W121b).' })
  @ApiOkResponse({ schema: { type: 'object' } })
  get(@CurrentActor() actor: Actor, @Param('flowId') flowId: string) {
    return this.flows.get(actor, flowId);
  }

  @Delete('connect-flows/:flowId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a connect flow', description: 'Its person only. Its PrimaryAPI invite is revoked.' })
  async cancel(@CurrentActor() actor: Actor, @Param('flowId') flowId: string): Promise<void> {
    await this.flows.cancel(actor, flowId);
  }

  /**
   * The browser comes back from PrimaryAPI. Public: the state in the path is the only authority,
   * and the query is never trusted (the connected app is read from PrimaryAPI).
   */
  @Public()
  @Get('connect/return/:state')
  @ApiExcludeEndpoint()
  async return(@Param('state') state: string, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const next = await this.flows.return(state, query);
    if (!next) throw notFound('This sign-in link is not valid.');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, next);
  }
}
