import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { notFound } from '../../common/lib/errors.js';
import { ConnectService } from '../services/connect.service.js';

/**
 * The fake connect service's consent screen (`OTTERFLO_CLOUD=fake`, tests and development only):
 * a session's address lands here, "connects" a made-up account (`?account=`, and `?also=` for a
 * second asset of the same consent), says no (`?deny=1`) or plays an organization whose admin must
 * approve Otterflo first (`?admin=1`), and sends the browser on to the session's redirect, as
 * Otterflo Cloud would.
 */
@ApiExcludeController()
@Public()
@Controller('v1/plugins/cloud/fake/consent')
export class FakeConnectController {
  constructor(private readonly connect: ConnectService) {}

  @Get(':sessionId')
  consent(
    @Param('sessionId') sessionId: string,
    @Query('account') account: string | undefined,
    @Query('also') also: string | undefined,
    @Query('deny') deny: string | undefined,
    @Query('admin') admin: string | undefined,
    @Res() res: Response,
  ): void {
    const fake = this.connect.fake;
    if (!fake) throw notFound('Not found.');
    let next: string;
    try {
      next = fake.consent(sessionId, {
        account: typeof account === 'string' ? account.slice(0, 200) : undefined,
        also: typeof also === 'string' ? also.slice(0, 200) : undefined,
        deny: deny === '1',
        adminConsent: admin === '1',
      });
    } catch {
      throw notFound('No sign-in here.');
    }
    res.redirect(302, next);
  }
}
