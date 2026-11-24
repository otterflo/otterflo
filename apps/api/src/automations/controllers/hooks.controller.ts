import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { HookAcceptedDto } from '../dto/automations.dto.js';
import { SIGNATURE_HEADER } from '../lib/signature.js';
import { AutomationHooksService, HookRateLimited } from '../services/automation-hooks.service.js';

/**
 * Incoming webhooks (contracts/automations.md, "Webhook"). Public: the signature is the proof.
 * Its body arrives raw (app.setup.ts reads `/v1/hooks` with a raw parser, at most 256 KB), so
 * the signature covers exactly the bytes sent.
 */
@ApiTags('Automations')
@Public()
@Controller('v1/hooks')
export class HooksController {
  constructor(private readonly hooks: AutomationHooksService) {}

  @Post(':hookId')
  @HttpCode(202)
  @ApiOperation({
    summary: "Fire an automation's webhook",
    description:
      'Sign `<t>.<raw body>` with HMAC-SHA256 and the secret, and send `Otterflo-Signature: t=<unix seconds>,v1=<hex>`, within 5 minutes. ' +
      'At most 256 KB; the first 64 KB are stored and given to the agent as data.',
  })
  @ApiHeader({ name: SIGNATURE_HEADER, required: true, description: 't=<unix seconds>,v1=<hex>' })
  @ApiAcceptedResponse({ type: HookAcceptedDto })
  @ApiUnauthorizedResponse({ type: ErrorResponse, description: 'The signature is missing, wrong or too old.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A replay of a delivery already received.' })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: "Too many requests for the hook, or today's runs are used up; `Retry-After`." })
  async receive(@Param('hookId') hookId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<HookAcceptedDto> {
    res.setHeader('Cache-Control', 'no-store');
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    try {
      return await this.hooks.receive(hookId, req.headers, body);
    } catch (error) {
      if (error instanceof HookRateLimited) res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
  }
}
