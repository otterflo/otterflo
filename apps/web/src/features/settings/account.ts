/**
 * Account (W27): the devices line from `GET /v1/me/devices`, and Better Auth calls that keep the
 * error's code, so a form can put each refusal under the right field.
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

/** A device the person is signed in on, from `GET /v1/me/devices`: one per browser. */
export interface Device {
  /** "Chrome on macOS", "Safari on iPhone", "the Otterflo app", "Unknown device". */
  name: string;
  /** When one of its sessions last signed in or refreshed: to within a day. */
  lastActiveAt: string | null;
  /** The device this page runs on; it comes first. */
  current: boolean;
}

export interface Devices {
  count: number;
  devices: Device[];
}

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** When a device was last active, only as finely as the API knows it: "today", "yesterday", "Nov 18". */
export function lastActiveLabel(at: string | null, now: Date = new Date()): string | null {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date);
}

/** "a", "a and b", "a, b and c". */
function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The Devices row (W27): "Signed in on 3 devices", and "This browser, Safari on iPhone (yesterday)
 * and the Otterflo app (Nov 18)". This browser comes first; the others say when they were last active.
 */
export function devicesLine(list: Devices, now: Date = new Date()): { title: string; detail: string; others: number } {
  const names = list.devices.map((device) => {
    if (device.current) return "This browser";
    const when = lastActiveLabel(device.lastActiveAt, now);
    return when ? `${device.name} (${when})` : device.name;
  });
  return {
    title: list.count === 1 ? "Signed in on 1 device" : `Signed in on ${list.count} devices`,
    detail: listOf(names),
    others: list.devices.filter((device) => !device.current).length,
  };
}

/** Better Auth's code for an action that needs a recent sign-in (its `freshAge`, a day by default). */
export const SESSION_NOT_FRESH = "SESSION_NOT_FRESH";

const needsFreshSignIn = (error: unknown) => error instanceof AuthError && error.code === SESSION_NOT_FRESH;

/** The Devices row when the list can't be read. Signing out the others still works, so the row keeps that button. */
export const DEVICES_UNAVAILABLE = { title: "Signed-in devices", detail: "Couldn't load the list" } as const;

/** Why Google or Microsoft couldn't be disconnected, in words for the row. */
export function disconnectProblem(error: unknown, provider = "Google"): string {
  if (needsFreshSignIn(error)) return `For your security, sign in again before you disconnect ${provider}.`;
  return error instanceof Error ? error.message : `Couldn't disconnect ${provider}. Try again.`;
}

/**
 * Why connecting Google or Microsoft didn't finish, from the ?error= and ?via= Better Auth sent the
 * page back with, or null. It links only the account's own address (contracts/product-api.md, "Auth").
 */
export function connectProblem(error: string | null, name: string, email: string): string | null {
  if (!error || error === "access_denied") return null;
  if (error === "email_does_not_match") return `Pick the ${name} account that uses ${email}.`;
  if (error === "account_already_linked_to_different_user") return `That ${name} account already signs in to another Otterflo account.`;
  return `Couldn't connect ${name}. Try again.`;
}
