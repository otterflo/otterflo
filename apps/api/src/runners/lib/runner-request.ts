// What the runners' guards put on a request. Framework-free.
import type { Request } from 'express';
import type { Runner } from '../entities/runner.entity.js';
import type { LeaseContext } from '../services/runners.service.js';

export interface RunnerRequest extends Request {
  /** Set by RunnerAuthGuard: the runner whose token came with the request. */
  runner?: Runner;
  /** Set by RunLeaseGuard: the run the lease opens. */
  lease?: LeaseContext;
}
