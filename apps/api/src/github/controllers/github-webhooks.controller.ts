import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiOperation, ApiPayloadTooLargeResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { WebhookResultDto } from '../dto/github.dto.js';
import { SIGNATURE_HEADER } from '../lib/webhook-signature.js';
import { GithubWebhooksService } from '../services/github-webhooks.service.js';

/**
 * GitHub's webhooks (contracts/github.md, "Webhooks"). Public: the provider's signature is the
 * proof. The body arrives raw (app.setup.ts reads `/v1/github/webhooks` with a raw parser, at
 * most 25 MB), so the signature covers exactly the bytes sent.
 */
@ApiTags('GitHub')
@Public()
@Controller('v1/github/webhooks')
export class GithubWebhooksController {
  constructor(private readonly webhooks: GithubWebhooksService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: "GitHub's webhooks", description: 'Every installation of the App. Signed with `X-Hub-Signature-256`; `X-GitHub-Delivery` is handled once.' })
  @ApiHeader({ name: SIGNATURE_HEADER, required: true, description: 'sha256=<hex>' })
  @ApiOkResponse({ type: WebhookResultDto })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  receive(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<WebhookResultDto> {
    res.setHeader('Cache-Control', 'no-store');
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    return this.webhooks.receive(req.headers, body);
  }
}
