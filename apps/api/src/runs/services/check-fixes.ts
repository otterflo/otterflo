import { Injectable } from '@nestjs/common';
import { unavailable } from '../../common/lib/errors.js';
import type { CheckFixClaim, VerifiedCheckFix } from '../lib/check-fix.js';

type Verifier = (target: { workspaceId: string; taskId: string }, claim: CheckFixClaim) => Promise<VerifiedCheckFix>;

/**
 * Checks a "Fix the failing check" claim before a task run starts (contracts/github.md, "Fixing a
 * failed check"). The GitHub module sets the verifier, as it sets the run context's `repos`
 * (RunContextParts), so RunsModule doesn't depend on it. Without GitHub, every claim is refused.
 */
@Injectable()
export class CheckFixes {
  private verifier: Verifier | null = null;

  set(verifier: Verifier): void {
    this.verifier = verifier;
  }

  verify(target: { workspaceId: string; taskId: string }, claim: CheckFixClaim): Promise<VerifiedCheckFix> {
    if (!this.verifier) return Promise.reject(unavailable("GitHub isn't set up on this server."));
    return this.verifier(target, claim);
  }
}
