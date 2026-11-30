import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { GithubInstallationsService } from '../services/github-installations.service.js';

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/**
 * GitHub's Setup URL (contracts/github.md, "Install"): the browser comes back here after the App
 * is installed, signed in to Otterflo, and goes on to the web app. Through Otterflo Cloud, the
 * cloud's Setup URL sends it here with `cloud_session` (and `error` when the install failed).
 */
@ApiTags('GitHub')
@ApiCookieAuth()
@Controller('v1/github/setup')
export class GithubSetupController {
  constructor(private readonly installations: GithubInstallationsService) {}

  @Get()
  @ApiExcludeEndpoint()
  async setup(@CurrentActor() actor: Actor, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const next = await this.installations.setup(actor, {
      installation_id: text(query.installation_id),
      setup_action: text(query.setup_action),
      state: text(query.state),
      code: text(query.code),
      cloud_session: text(query.cloud_session),
      error: text(query.error),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, next);
  }
}
