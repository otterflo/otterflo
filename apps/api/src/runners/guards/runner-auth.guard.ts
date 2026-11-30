import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { unauthorized } from '../../common/lib/errors.js';
import type { RunnerRequest } from '../lib/runner-request.js';
import { bearerToken, RUNNER_TOKEN_PREFIX } from '../lib/runner-tokens.js';
import { RunnersService } from '../services/runners.service.js';

/**
 * A remote runner's channel (contracts/remote-runners.md, "The channel"): `Authorization: Bearer
 * ofrn_…`, a runner that isn't revoked. Routes using it are @Public(): no session or API key.
 */
@Injectable()
export class RunnerAuthGuard implements CanActivate {
  constructor(private readonly runners: RunnersService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RunnerRequest>();
    const token = bearerToken(req.header('authorization'), RUNNER_TOKEN_PREFIX);
    if (!token) throw unauthorized('Send the runner token: Authorization: Bearer ofrn_…');
    req.runner = await this.runners.authenticate(token);
    return true;
  }
}
