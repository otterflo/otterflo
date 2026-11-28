import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { notFound } from '../../common/lib/errors.js';
import { PrimaryApiService } from '../services/primaryapi.service.js';

/**
 * The fake PrimaryAPI's consent screen (`PRIMARYAPI_PROVIDER=fake`, tests and development only):
 * an invite's continue address lands here, "connects" a made-up account (`?account=`) or says no
 * (`?deny=1`), and sends the browser on to the invite's redirect, as PrimaryAPI would.
 */
@ApiExcludeController()
@Public()
@Controller('v1/plugins/primaryapi/fake/consent')
export class FakePrimaryApiController {
  constructor(private readonly primaryapi: PrimaryApiService) {}

  @Get(':inviteId')
  consent(@Param('inviteId') inviteId: string, @Query('account') account: string | undefined, @Query('deny') deny: string | undefined, @Res() res: Response): void {
    const fake = this.primaryapi.fake;
    if (!fake) throw notFound('Not found.');
    let next: string;
    try {
      next = fake.consent(inviteId, { account: typeof account === 'string' ? account.slice(0, 200) : undefined, deny: deny === '1' });
    } catch {
      throw notFound('No invite here.');
    }
    res.redirect(302, next);
  }
}
