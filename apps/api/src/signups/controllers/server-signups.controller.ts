import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AddSignupAllowedDto, SignupAllowedDto, SignupSettingsDto } from '../dto/signups.dto.js';
import { SignupAllowlistService } from '../services/signup-allowlist.service.js';

/** Who may sign up on this server (contracts/product-api.md, "Sign-ups"): server admins only. */
@ApiTags('Server')
@Controller('v1/server/sign-ups')
export class ServerSignupsController {
  constructor(private readonly allowlist: SignupAllowlistService) {}

  @Get()
  @ApiOperation({ summary: 'Who may sign up', description: 'SIGNUP_MODE, the lists in the settings and the list server admins keep. Server admins, signed in.' })
  @ApiOkResponse({ type: SignupSettingsDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  view(@CurrentActor() actor: Actor): Promise<SignupSettingsDto> {
    return this.allowlist.view(actor);
  }

  @Post('allowed')
  @ApiOperation({ summary: 'Let an address or a whole domain sign up', description: 'Counts while SIGNUP_MODE is `invite`. Server admins, signed in.' })
  @ApiCreatedResponse({ type: SignupAllowedDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'On the list already.' })
  add(@CurrentActor() actor: Actor, @Body() body: AddSignupAllowedDto): Promise<SignupAllowedDto> {
    return this.allowlist.add(actor, body);
  }

  @Delete('allowed/:entryId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take an address or a domain off the list', description: 'Accounts made already stay. Server admins, signed in.' })
  @ApiNoContentResponse()
  remove(@CurrentActor() actor: Actor, @Param('entryId') entryId: string): Promise<void> {
    return this.allowlist.remove(actor, entryId);
  }
}
