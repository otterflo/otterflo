import { Body, Controller, Delete, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiExcludeEndpoint, ApiForbiddenResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ConnectGithubAnswerDto, ConnectGithubDto, MyGithubAccountDto } from '../dto/github-accounts.dto.js';
import { GithubAccountsService } from '../services/github-accounts.service.js';

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/**
 * The signed-in person's own GitHub account (contracts/github-accounts.md, "REST (product API)"):
 * Settings › Connected accounts and the pull request page's bar read and connect it here. The
 * browser comes back from GitHub (or Otterflo Cloud) to the callback.
 */
@ApiTags('Me')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/me/github')
export class GithubAccountsController {
  constructor(private readonly accounts: GithubAccountsService) {}

  @Get()
  @ApiOperation({ summary: 'Your GitHub account', description: 'Whether you can connect one here, and the one you connected. Never a token. Signed-in people only.' })
  @ApiOkResponse({ type: MyGithubAccountDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Called with an API key, a run or an agent.' })
  account(@CurrentActor() actor: Actor): Promise<MyGithubAccountDto> {
    return this.accounts.account(actor);
  }

  @Post('connect')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Connect your GitHub account',
    description:
      "Where the browser goes to connect: GitHub's page (self-hosted with its own App) or Otterflo Cloud's confirmation page. `returnTo` is the web page to come back to. Connecting again while connected replaces the link. `503 unavailable` when sign-in isn't available here.",
  })
  @ApiOkResponse({ type: ConnectGithubAnswerDto })
  connect(@CurrentActor() actor: Actor, @Body() body: ConnectGithubDto): Promise<ConnectGithubAnswerDto> {
    return this.accounts.connect(actor, body.returnTo);
  }

  @Get('callback')
  @ApiExcludeEndpoint()
  async callback(@CurrentActor() actor: Actor, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const next = await this.accounts.callback(actor, {
      code: text(query.code),
      state: text(query.state),
      error: text(query.error),
      github_session: text(query.github_session),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, next);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Disconnect your GitHub account', description: "Revokes this sign-in's token (never your authorization of the App) and forgets it. `204` also with none." })
  @ApiNoContentResponse()
  async disconnect(@CurrentActor() actor: Actor): Promise<void> {
    await this.accounts.disconnect(actor);
  }
}
