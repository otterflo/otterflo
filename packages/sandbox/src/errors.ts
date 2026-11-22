export type SandboxErrorCode =
  | 'docker_unavailable'
  | 'docker_error'
  | 'image_missing'
  | 'not_found'
  | 'invalid'
  | 'no_network'
  | 'too_large';

/** A sandbox operation that failed. `message` is plain and safe to show. */
export class SandboxError extends Error {
  override name = 'SandboxError';
  readonly code: SandboxErrorCode;
  /** HTTP status from the Docker Engine API, when there was one. */
  readonly status?: number;

  constructor(code: SandboxErrorCode, message: string, options?: { status?: number; cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    if (options?.status !== undefined) this.status = options.status;
  }
}

export function isSandboxError(error: unknown, code?: SandboxErrorCode): error is SandboxError {
  return error instanceof SandboxError && (code === undefined || error.code === code);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
