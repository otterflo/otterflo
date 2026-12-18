// A provider's failure as the API's error (contracts/github.md, "Errors"). Framework-free.
import { AppError, invalid, unavailable } from '../../common/lib/errors.js';
import { reportFailure } from '../../error-reports/lib/request-facts.js';
import { ProviderError } from './github-provider.js';

/**
 * Unreachable, 5xx and 429 are 503 (try again); 501 says what isn't built; the rest is `message`, a
 * 400. A provider that knows the answer better says it (`problem`: Otterflo Cloud's refusals).
 */
export function providerProblem(error: unknown, message: string): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ProviderError) {
    // GitHub's own words and status, for error tracking (contracts/product-api.md, "Error tracking").
    reportFailure('github.provider', error, { answer: message });
    if (error.problem) return error.problem;
    if (error.status === 501) return unavailable(error.message);
    if (error.transient) return unavailable("GitHub can't be reached right now. Try again shortly.");
    return invalid(message);
  }
  throw error;
}
