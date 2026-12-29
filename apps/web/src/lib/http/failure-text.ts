import { ApiError } from "./errors";

/**
 * What to tell somebody about something that didn't go through: the server's own sentence, or
 * `fallback` when it gave none. A page knows what somebody was doing, so its words say more than the
 * general ones an error has then.
 */
export function failureText(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  if (error instanceof ApiError && !error.spoken) return fallback;
  return error.message;
}
