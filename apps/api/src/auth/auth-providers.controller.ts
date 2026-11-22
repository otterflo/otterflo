import { Controller, Get, Module } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { InjectEnv } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { Public } from './actor.js';

class AuthProvidersDto {
  @ApiProperty({ description: 'Sign in with Google: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.' })
  google: boolean;
}

/** The sign-in methods this server offers besides email and password, for the sign-in page. */
@ApiTags('Auth')
@Controller('v1/auth/providers')
export class AuthProvidersController {
  private readonly providers: AuthProvidersDto;

  constructor(@InjectEnv() env: Env) {
    this.providers = { google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) };
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Sign-in methods besides email and password', description: 'Public: the sign-in page reads it before anyone signs in.' })
  @ApiOkResponse({ type: AuthProvidersDto })
  get(): AuthProvidersDto {
    return { ...this.providers };
  }
}

@Module({ controllers: [AuthProvidersController] })
export class AuthProvidersModule {}
