import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { StorageKeyKeptDto } from '../dto/cloud.dto.js';
import { StorageKeyService } from '../services/storage-key.service.js';

/** The storage key in Settings › Otterflo Cloud (W135a, W135b): server admins only. */
@ApiTags('Otterflo Cloud')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/server/storage-key')
export class StorageKeyController {
  constructor(private readonly keys: StorageKeyService) {}

  @Get()
  @ApiOperation({ summary: 'The storage key’s versions and its backup', description: 'Server admins. Never key material.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  view(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.keys.view(actor);
  }

  @Post('export')
  @HttpCode(200)
  @ApiOperation({ summary: 'Download the storage key', description: 'Server admins signed in within the last 10 minutes (403 `reauthenticate` otherwise). Recorded; at most 5 an hour.' })
  @ApiProduces('text/plain')
  async export(@CurrentActor() actor: Actor, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { text } = await this.keys.export(req, actor);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="otterflo-storage-key.txt"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(text);
  }

  @Post('kept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say a copy of the storage key is kept outside the server', description: 'Ends the backup banner for that version.' })
  @ApiOkResponse({ schema: { type: 'object' } })
  kept(@CurrentActor() actor: Actor, @Body() body: StorageKeyKeptDto) {
    return this.keys.kept(actor, body.version);
  }
}
