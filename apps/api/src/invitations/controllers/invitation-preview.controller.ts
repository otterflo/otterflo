import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { rateLimited } from '../../common/lib/errors.js';
import { InvitationPreviewDto } from '../dto/invitation-preview.dto.js';
import { InvitationPreviewService } from '../services/invitation-preview.service.js';
import { PREVIEW_RATE_LIMIT, PreviewRateLimitService } from '../services/preview-rate-limit.service.js';

@ApiTags('Invitations')
@Controller('v1/invitations')
export class InvitationPreviewController {
  constructor(
    private readonly previews: InvitationPreviewService,
    private readonly limits: PreviewRateLimitService,
  ) {}

  @Get(':invitationId')
  @Public()
  @ApiOperation({
    summary: 'What an invite link says, signed in or not',
    description:
      'The workspace, who sent it, the role, its status (`expired` once past `expiresAt`) and the invited address, masked. ' +
      'Signed in as the invitee, a pending invitation also lists the teams, people and agents. ' +
      `Accept and decline with Better Auth. At most ${PREVIEW_RATE_LIMIT} requests a minute per address.`,
  })
  @ApiOkResponse({ type: InvitationPreviewDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No invitation has that id.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async preview(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('invitationId') invitationId: string,
  ): Promise<InvitationPreviewDto> {
    // It differs by who is signed in, so nothing keeps a copy.
    res.setHeader('Cache-Control', 'private, no-store');
    const limit = await this.limits.take(req.ip);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      throw rateLimited('Too many invite previews from this address. Try again in a minute.');
    }
    return this.previews.preview(req, invitationId);
  }
}
