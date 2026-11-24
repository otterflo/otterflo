import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { unauthorized } from '../../common/lib/errors.js';
import type { RunnerRequest } from '../lib/runner-request.js';
import { bearerToken, RUN_LEASE_PREFIX } from '../lib/runner-tokens.js';
import { RunnersService } from '../services/runners.service.js';

/**
 * One run's calls from the remote runner that claimed it (contracts/remote-runners.md, "A run on a
 * remote runner"): `Authorization: Bearer ofrl_…`, for the run in the path only (404 for any
 * other), from a runner that isn't revoked. Routes using it are @Public().
 */
@Injectable()
export class RunLeaseGuard implements CanActivate {
  constructor(private readonly runners: RunnersService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RunnerRequest>();
    const token = bearerToken(req.header('authorization'), RUN_LEASE_PREFIX);
    if (!token) throw unauthorized("Send the run's lease: Authorization: Bearer ofrl_…");
    req.lease = await this.runners.authenticateLease(token, String(req.params.runId ?? ''));
    // Every call for one of a runner's runs counts against that runner's limit.
    await this.runners.limit(req.lease.runnerId, 'run');
    return true;
  }
}
