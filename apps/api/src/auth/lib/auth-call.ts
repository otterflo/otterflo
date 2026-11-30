import type { Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { AppError, codeForStatus, conflict } from '../../common/lib/errors.js';

/** Better Auth error codes that mean "already exists". */
const CONFLICT_CODES = new Set([
  'ORGANIZATION_ALREADY_EXISTS',
  'ORGANIZATION_SLUG_ALREADY_TAKEN',
  'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION',
  'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION',
]);

/** A Better Auth APIError as a contract error; anything else is returned unchanged. */
export function fromAuthError(error: unknown): unknown {
  if (!error || typeof error !== 'object' || (error as { name?: unknown }).name !== 'APIError') return error;
  const { statusCode, body, message } = error as {
    statusCode?: number;
    body?: { code?: string; message?: string };
    message?: string;
  };
  const status = typeof statusCode === 'number' ? statusCode : 500;
  const text = body?.message ?? message ?? 'Request failed.';
  if (body?.code && CONFLICT_CODES.has(body.code)) return conflict(text);
  return new AppError(codeForStatus(status), status >= 500 ? 'Something went wrong.' : text, status);
}

/**
 * Calls a Better Auth server API as the caller: forwards the request's headers (the session
 * cookie) and copies any Set-Cookie back to the response.
 */
export async function callAuthAsCaller<T>(
  req: Request,
  res: Response | undefined,
  call: (headers: Headers) => Promise<{ headers: Headers | null; response: T }>,
): Promise<T> {
  try {
    const { headers, response } = await call(fromNodeHeaders(req.headers));
    const cookies = headers?.getSetCookie?.() ?? [];
    if (res && cookies.length) res.append('Set-Cookie', cookies);
    return response;
  } catch (error) {
    throw fromAuthError(error);
  }
}
