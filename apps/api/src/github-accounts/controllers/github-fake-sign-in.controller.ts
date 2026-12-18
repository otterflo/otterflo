import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { notFound } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { GITHUB_PERSON_CALLBACK_PATH, type PersonSessionError } from '../../github/lib/cloud-github.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../../github/lib/github-provider.js';
import { CloudGithubProvider } from '../../github/services/cloud-github.provider.js';
import { FakeGithubProvider } from '../../github/services/fake-github.provider.js';

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const PERSON_ERRORS: readonly PersonSessionError[] = ['denied', 'expired', 'github_account_in_use', 'github_unavailable', 'failed'];

/**
 * People's GitHub sign-in in tests and development only (contracts/github-accounts.md, "The `fake`
 * provider"), never in production (the fakes are refused there):
 * - `GET /v1/github/fake/authorize`: GitHub's authorize page for the `fake` provider. The person
 *   authorizes as `login` (or says no with `deny=1`), and the browser goes straight back to the
 *   callback with a code bound to the PKCE challenge.
 * - `GET /v1/github/cloud/fake/people/:sessionId`: Otterflo Cloud's confirmation page and GitHub's,
 *   played by the fake cloud (`OTTERFLO_CLOUD=fake`), back to the callback with `github_session`.
 */
@ApiExcludeController()
@Public()
@Controller('v1/github')
export class GithubFakeSignInController {
  constructor(
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Get('fake/authorize')
  authorize(
    @Query('state') state: string | undefined,
    @Query('login') login: string | undefined,
    @Query('code_challenge') challenge: string | undefined,
    @Query('redirect_uri') redirectUri: string | undefined,
    @Query('deny') deny: string | undefined,
    @Res() res: Response,
  ): void {
    if (!(this.provider instanceof FakeGithubProvider) || this.env.NODE_ENV === 'production') throw notFound('Not found.');
    const callback = `${this.env.API_PUBLIC_URL.replace(/\/+$/, '')}${GITHUB_PERSON_CALLBACK_PATH}`;
    if (typeof state !== 'string' || !state || state.length > 200 || redirectUri !== callback) throw notFound('No sign-in here.');
    const back = new URL(callback);
    back.searchParams.set('state', state);
    if (deny === '1') back.searchParams.set('error', 'access_denied');
    else {
      if (typeof login !== 'string' || !LOGIN.test(login) || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw notFound('No sign-in here.');
      back.searchParams.set('code', this.provider.people.authorize({ login, challenge, redirectUri: callback }));
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, `${back.pathname}${back.search}`);
  }

  @Get('cloud/fake/people/:sessionId')
  async person(
    @Param('sessionId') sessionId: string,
    @Query('login') login: string | undefined,
    @Query('deny') deny: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const fake = this.provider instanceof CloudGithubProvider ? this.provider.fake : null;
    if (!fake || this.env.NODE_ENV === 'production') throw notFound('Not found.');
    let next: string;
    try {
      next = await fake.personSignIn(sessionId.slice(0, 64), {
        ...(typeof login === 'string' && LOGIN.test(login) ? { login } : {}),
        deny: deny === '1',
        ...(PERSON_ERRORS.includes(error as PersonSessionError) ? { error: error as PersonSessionError } : {}),
      });
    } catch {
      throw notFound('This link has ended. Go back to Otterflo and start again.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, next);
  }
}
