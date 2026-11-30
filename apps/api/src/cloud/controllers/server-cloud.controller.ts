import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { PasteCloudKeyDto, StartLinkDto, UpdateCloudLinkDto } from '../dto/cloud.dto.js';
import { CloudEventsService } from '../services/cloud-events.service.js';
import { CloudLinkService } from '../services/cloud-link.service.js';
import { CloudUsesService } from '../services/cloud-uses.service.js';

/**
 * The browser's return from app.otterflo.com, and the fake cloud's pages. Public: the state is the
 * authority on the return, and the fake's pages exist only with `OTTERFLO_CLOUD=fake`. Registered
 * before ServerCloudController so `link/return` is never read as a request id.
 */
@ApiTags('Otterflo Cloud')
@Public()
@Controller('v1/server/cloud')
export class ServerCloudReturnController {
  constructor(private readonly link: CloudLinkService) {}

  @Get('link/return')
  @ApiExcludeEndpoint()
  async return(@Req() req: Request, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const next = await this.link.return(req, query);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, next);
  }

  @Get('approve/return')
  @ApiExcludeEndpoint()
  async approveReturn(@Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const next = await this.link.approveReturn(query);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, next);
  }

  @Get('fake/link')
  @ApiExcludeEndpoint()
  fakeLink(@Query() query: Record<string, unknown>, @Res() res: Response): void {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, this.link.fakeLink(query));
  }

  @Get('fake/approve')
  @ApiExcludeEndpoint()
  async fakeApprove(@Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, await this.link.fakeApprove(query));
  }
}

/** The server's link to Otterflo Cloud (contracts/cloud-services.md, "Product API routes"). */
@ApiTags('Otterflo Cloud')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/server/cloud')
export class ServerCloudController {
  constructor(
    private readonly link: CloudLinkService,
    private readonly events: CloudEventsService,
    private readonly uses: CloudUsesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The server’s Otterflo Cloud link', description: 'Everyone signed in sees the link and its services; server admins also see the key’s last 4 and this month’s usage.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  async get(@CurrentActor() actor: Actor) {
    void this.events.floor('opened').catch(() => undefined);
    return this.link.view(actor);
  }

  @Get('uses')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What this server uses Otterflo Cloud for', description: 'Server admins. Counts for Settings › Otterflo Cloud and Unlink’s “What stops”: app accounts through the cloud and their providers, routines that would pause, workspaces on cloud models, GitHub through Otterflo’s App, storage in use.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  usesOf(@CurrentActor() actor: Actor) {
    return this.uses.view(actor);
  }

  @Post('link')
  @ApiOperation({ summary: 'Link this server', description: 'Server admins, signed in. Open `url` in a new tab; poll the request until it ends.' })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  start(@CurrentActor() actor: Actor, @Body() body: StartLinkDto) {
    return this.link.start(actor, body);
  }

  @Get('link/:requestId')
  @ApiOperation({ summary: 'A link request', description: 'Its person only: `pending`, `linked`, `failed`, `expired` or `canceled`, with `reason`.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  request(@CurrentActor() actor: Actor, @Param('requestId') requestId: string) {
    return this.link.request(actor, requestId);
  }

  @Delete('link/:requestId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a link request' })
  @ApiNoContentResponse()
  async cancel(@CurrentActor() actor: Actor, @Param('requestId') requestId: string): Promise<void> {
    await this.link.cancel(actor, requestId);
  }

  @Put('key')
  @ApiOperation({ summary: 'Paste a key instead', description: 'Server admins, signed in. Checked with Otterflo Cloud first; sealed; never returned.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  paste(@CurrentActor() actor: Actor, @Body() body: PasteCloudKeyDto) {
    return this.link.paste(actor, body.key);
  }

  @Patch()
  @ApiOperation({ summary: 'Change the server’s name or its services’ switches', description: 'Turning on a service the key lacks answers 202 with the page where the account approves it.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiAcceptedResponse({ schema: { type: 'object', properties: { url: { type: 'string' } } } })
  async update(@CurrentActor() actor: Actor, @Body() body: UpdateCloudLinkDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.link.update(actor, body);
    if (result.status === 202) {
      res.status(202);
      return { url: result.url };
    }
    return result.view;
  }

  @Post('key/rotate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the key', description: 'The old key stops at the new one’s first use, at most 24 hours later.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  rotate(@CurrentActor() actor: Actor) {
    return this.link.rotate(actor);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Unlink this server', description: 'The key is revoked at once. 409 `storage_in_use` while files are in Otterflo Cloud storage.' })
  @ApiNoContentResponse()
  async unlink(@CurrentActor() actor: Actor): Promise<void> {
    await this.link.unlink(actor);
  }
}
