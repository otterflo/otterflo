import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Public } from '../decorators/public.decorator.js';
import { AuthProvidersDto } from '../dto/auth-providers.dto.js';
import { microsoftEnabled } from '../lib/microsoft-sign-in.js';

/** The sign-in methods this server offers besides email and password, for the sign-in page. */
@ApiTags('Auth')
@Controller('v1/auth/providers')
export class AuthProvidersController {
  private readonly providers: AuthProvidersDto;

  constructor(@InjectEnv() env: Env) {
    this.providers = { google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), microsoft: microsoftEnabled(env) };
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Sign-in methods besides email and password', description: 'Public: the sign-in page reads it before anyone signs in.' })
  @ApiOkResponse({ type: AuthProvidersDto })
  get(): AuthProvidersDto {
    return { ...this.providers };
  }
}
