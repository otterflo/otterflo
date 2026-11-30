import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ApproveDeviceCodeDto, AskDeviceCodeDto, DeviceCodeAnswer, DeviceCodeRequestDto, DeviceTokenAnswer, DeviceTokenDto } from '../dto/runner-codes.dto.js';
import { RunnerCodesService } from '../services/runner-codes.service.js';

/**
 * Signing a runner in with a code (contracts/run-locations.md, "Signing the runner in: a code"):
 * the runner asks and polls without a sign-in; the person approves at `<WEB_URL>/runner`, signed in
 * in a browser.
 */
@ApiTags('Runners')
@Controller('v1/runner/device-codes')
export class RunnerCodesController {
  constructor(private readonly codes: RunnerCodesService) {}

  @Post()
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask for a sign-in code (the runner)', description: 'No sign-in. 10 a minute per address. Both codes live 10 minutes and work once.' })
  @ApiOkResponse({ type: DeviceCodeAnswer })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  ask(@Req() req: Request, @Body() body: AskDeviceCodeDto): Promise<DeviceCodeAnswer> {
    return this.codes.ask(body, req.ip ?? null);
  }

  @Post('token')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: "Fetch the runner's token (the runner)",
    description: 'Once, after the code was approved. Otherwise 400 with `authorization_pending`, `slow_down`, `expired_token` or `access_denied`.',
  })
  @ApiOkResponse({ type: DeviceTokenAnswer })
  @ApiBadRequestResponse({ type: ErrorResponse })
  token(@Body() body: DeviceTokenDto): Promise<DeviceTokenAnswer> {
    return this.codes.token(body.deviceCode);
  }

  @Get(':userCode')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'What asked for a code', description: 'Signed in, in a browser. 5 different codes a minute.' })
  @ApiOkResponse({ type: DeviceCodeRequestDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'An unknown or expired code.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  describe(@CurrentActor() actor: Actor, @Param('userCode') userCode: string): Promise<DeviceCodeRequestDto> {
    return this.codes.describe(actor, userCode);
  }

  @Post(':userCode/approve')
  @HttpCode(204)
  @ApiCookieAuth()
  @ApiOperation({
    summary: 'Approve a runner',
    description: 'Signed in, in a browser only. `server`: Just me, while the workspace allows personal servers. `workspace`: a team server, owners and admins only.',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a browser session, a member asking for a team server, or personal servers turned off.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The code was answered already, or the name is taken.' })
  async approve(@CurrentActor() actor: Actor, @Param('userCode') userCode: string, @Body() body: ApproveDeviceCodeDto): Promise<void> {
    await this.codes.approve(actor, userCode, body);
  }

  @Post(':userCode/deny')
  @HttpCode(204)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Deny a runner', description: 'Signed in.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The code was answered already.' })
  async deny(@CurrentActor() actor: Actor, @Param('userCode') userCode: string): Promise<void> {
    await this.codes.deny(actor, userCode);
  }
}
