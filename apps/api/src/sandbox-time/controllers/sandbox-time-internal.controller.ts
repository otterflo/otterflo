import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RecordSandboxTimeDto, type SandboxTimeAnswer } from '../dto/sandbox-time.dto.js';
import { SandboxTimeService } from '../services/sandbox-time.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Hosted Otterflo's runners' sandbox time (contracts/run-locations.md, "Usage records"): one record
 * per sandbox per minute it runs. For the runner only, with `AGENTS_SERVICE_TOKEN`; `/internal`
 * is not reachable through the public proxy.
 */
@ApiExcludeController()
@Public()
@Controller('internal/sandbox-time')
export class SandboxTimeInternalController {
  constructor(
    private readonly sandboxTime: SandboxTimeService,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Post('records')
  @HttpCode(202)
  record(@Req() req: Request, @Body() body: RecordSandboxTimeDto): Promise<SandboxTimeAnswer> {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
    return this.sandboxTime.record(body);
  }
}
