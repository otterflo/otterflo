import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { unauthorized } from '../../common/lib/errors.js';
import type { Runner } from '../entities/runner.entity.js';
import type { RunnerRequest } from '../lib/runner-request.js';
import type { LeaseContext } from '../services/runners.service.js';

/** The runner RunnerAuthGuard authenticated. */
export const CurrentRunner = createParamDecorator((_data: unknown, context: ExecutionContext): Runner => {
  const runner = context.switchToHttp().getRequest<RunnerRequest>().runner;
  if (!runner) throw unauthorized();
  return runner;
});

/** The run RunLeaseGuard's lease opens. */
export const CurrentLease = createParamDecorator((_data: unknown, context: ExecutionContext): LeaseContext => {
  const lease = context.switchToHttp().getRequest<RunnerRequest>().lease;
  if (!lease) throw unauthorized();
  return lease;
});
