import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { notFound } from '../../common/lib/errors.js';
import { CloudGithubProvider } from '../services/cloud-github.provider.js';

/**
 * The fake cloud's GitHub install page (`OTTERFLO_CLOUD=fake`, tests and development only): an
 * install session's address lands here, installs Otterflo's App on `installation_id` (the fake
 * GitHub's first installation, unless said), or says no (`deny=1`), or fails as GitHub can
 * (`error=`), and sends the browser back to the server's setup route, as Otterflo Cloud's Setup URL
 * would.
 */
@ApiExcludeController()
@Public()
@Controller('v1/github/cloud/fake/install')
export class GithubFakeCloudController {
  constructor(private readonly provider: CloudGithubProvider) {}

  @Get(':sessionId')
  install(
    @Param('sessionId') sessionId: string,
    @Query('installation_id') installation: string | undefined,
    @Query('deny') deny: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ): void {
    const fake = this.provider.fake;
    if (!fake) throw notFound('Not found.');
    let next: string;
    try {
      next = fake.install(sessionId, {
        ...(typeof installation === 'string' ? { installation: installation.slice(0, 20) } : {}),
        deny: deny === '1',
        ...(typeof error === 'string' ? { error: error.slice(0, 40) } : {}),
      });
    } catch {
      throw notFound('No install here.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, next);
  }
}
