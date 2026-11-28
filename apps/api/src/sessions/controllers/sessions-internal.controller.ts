import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { SessionStateReportDto } from '../dto/sessions.dto.js';
import { SessionsService } from '../services/sessions.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * For the runner only (contracts/agent-runs.md, "Runner protocol for sessions"):
 * `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`. `/internal` is never public.
 */
@ApiExcludeController()
@Public()
@Controller('internal/sessions')
export class SessionsInternalController {
  constructor(
    private readonly sessions: SessionsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** What became of a session's sandbox: `resuming`, `ready`, `paused` or `gone` (with `reason`). */
  @Post(':sessionId/state')
  @HttpCode(204)
  async state(@Req() req: Request, @Param('sessionId') sessionId: string, @Body() body: SessionStateReportDto): Promise<void> {
    this.checkServiceToken(req);
    await this.sessions.report(sessionId, body);
  }

  /** A storage token for an evicted session's unsaved edits, for the share root of its folder. */
  @Post(':sessionId/storage-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  storageToken(@Req() req: Request, @Param('sessionId') sessionId: string): Promise<{ token: string; expiresAt: Date }> {
    this.checkServiceToken(req);
    return this.sessions.storageToken(sessionId);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
