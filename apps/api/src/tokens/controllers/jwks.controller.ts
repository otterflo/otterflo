import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { JwkSet } from '../lib/jwt.js';
import { SigningKeysService } from '../services/signing-keys.service.js';
import { JwkSetDto } from '../dto/tokens.dto.js';

@ApiTags('Storage access')
@Controller('.well-known')
export class JwksController {
  constructor(private readonly keys: SigningKeysService) {}

  @Get('jwks.json')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Public keys for storage access tokens',
    description: 'The storage service verifies access tokens with these. Retired keys stay listed until their tokens expire.',
  })
  @ApiOkResponse({ type: JwkSetDto })
  jwks(): Promise<JwkSet> {
    return this.keys.jwks();
  }
}
