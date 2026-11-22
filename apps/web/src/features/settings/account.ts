/**
 * Account (W27): the sign-in devices line, read from session user agents, and Better Auth calls
 * that keep the error's code, so a form can put each refusal under the right field.
 */
import { authErrorMessage } from "@/lib/auth/auth-client";

/** A Better Auth refusal: its sentence as the message, plus its code and status. */
export class AuthError extends Error {
  override name = "AuthError";
  readonly code: string | undefined;
  readonly status: number | undefined;
  constructor(error: { code?: string; message?: string; status?: number }) {
    super(authErrorMessage(error));
    this.code = error.code;
    this.status = error.status;
  }
}

/** Runs a Better Auth client call; its `{ error }` answer is thrown as an `AuthError`. */
export async function authCall<T>(
  call: Promise<{ data: T | null; error: { code?: string; message?: string; status?: number } | null }>,
): Promise<T> {
  const result = await call;
  if (result.error) throw new AuthError(result.error);
  return result.data as T;
}

function operatingSystem(userAgent: string): string | null {
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return "Android";
  if (/CrOS/.test(userAgent)) return "Chromebook";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Linux/.test(userAgent)) return "Linux";
  return null;
}

function browser(userAgent: string): string | null {
  if (/Edg(A|iOS)?\//.test(userAgent)) return "Edge";
  if (/OPR\/|Opera/.test(userAgent)) return "Opera";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return null;
}

/**
 * A device as the board names it: "Safari on iPhone", "Chrome on Windows", "the Otterflo app on
 * a Mac". Null when the user agent doesn't say (a script, say).
 */
export function describeDevice(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const os = operatingSystem(userAgent);
  if (/Otterflo|Tauri/i.test(userAgent)) {
    if (!os) return "the Otterflo app";
    return `the Otterflo app on ${/^[AEIOU]/.test(os) ? "an" : "a"} ${os}`;
  }
  const name = browser(userAgent);
  if (name && os) return `${name} on ${os}`;
  return name ?? (os ? `a browser on ${os}` : null);
}

/** "a", "a and b", "a, b and c". */
function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The Devices row: "Signed in on 3 devices" and "This browser, Safari on iPhone and the Otterflo
 * app on a Mac". This browser comes first; the others are named once each.
 */
export function devicesSummary(
  sessions: readonly { id: string; userAgent?: string | null }[],
  currentId: string | null | undefined,
): { title: string; detail: string; others: number } {
  const count = sessions.length;
  const others = sessions.filter((session) => session.id !== currentId);
  const names: string[] = [];
  if (sessions.some((session) => session.id === currentId)) names.push("This browser");
  for (const session of others) {
    const name = describeDevice(session.userAgent) ?? "another device";
    if (!names.includes(name)) names.push(name);
  }
  return {
    title: count === 1 ? "Signed in on 1 device" : `Signed in on ${count} devices`,
    detail: listOf(names),
    others: others.length,
  };
}
