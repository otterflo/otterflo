import { Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CloudLinkService } from '../services/cloud-link.service.js';

/**
 * For the storage service only (contracts/object-storage.md, "Otterflo Cloud credentials"):
 * `Authorization: Bearer <STORAGE_SERVICE_TOKEN>`. `/internal` is never public.
 */
@ApiExcludeController()
@Public()
@Controller('internal/cloud')
export class CloudInternalController {
  constructor(private readonly link: CloudLinkService) {}

  @Post('storage-credentials')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  storageCredentials(@Req() req: Request) {
    return this.link.storageCredentials(req.header('authorization'));
  }
}
