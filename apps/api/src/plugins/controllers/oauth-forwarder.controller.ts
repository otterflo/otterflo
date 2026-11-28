import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { notFound } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { PrimaryApiService } from '../services/primaryapi.service.js';

/**
 * The sign-in address a workspace's own apps in PrimaryAPI send people back to
 * (contracts/plugins.md, "Your own apps"): `GET /oauth/:provider/callback` answers 302 to
 * PrimaryAPI's callback with the query untouched. The target host is fixed, so it is no open
 * redirect; the query (a live authorization code) is never logged.
 */
@ApiExcludeController()
@Public()
@Controller('oauth')
export class OAuthForwarderController {
  constructor(
    private readonly primaryapi: PrimaryApiService,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Get(':provider/callback')
  forward(@Param('provider') provider: string, @Query() _query: unknown, @Req() req: Request, @Res() res: Response): void {
    if (this.primaryapi.mode === 'off' || !/^[a-z0-9-]{1,40}$/.test(provider)) throw notFound('Not found.');
    const at = req.originalUrl.indexOf('?');
    const query = at >= 0 ? req.originalUrl.slice(at) : '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, `${this.env.PRIMARYAPI_CALLBACK_URL}/${provider}${query}`);
  }
}
