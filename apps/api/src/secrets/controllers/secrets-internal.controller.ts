import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { SecretValuesRequestDto } from '../dto/secrets.dto.js';
import { type RunSecretValues, SecretRunsService } from '../services/secret-runs.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The runner fetches a run's secret values right before its agent starts (contracts/secrets.md,
 * "API to runner"): `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`, never through the public
 * proxy, like the rest of /internal/runs.
 */
@ApiExcludeController()
@Public()
@Controller('internal/runs/:runId/secrets')
export class SecretsInternalController {
  constructor(
    private readonly runs: SecretRunsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Post()
  @HttpCode(200)
  // It holds values: no caching anywhere.
  @Header('Cache-Control', 'no-store')
  values(@Req() req: Request, @Param('runId') runId: string, @Body() body: SecretValuesRequestDto): Promise<RunSecretValues> {
    this.checkServiceToken(req);
    return this.runs.values(runId, body.refs);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
