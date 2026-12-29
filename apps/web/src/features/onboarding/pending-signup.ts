/**
 * What the sign-up page keeps on this device until the company is confirmed: the address the code
 * went to and the lookup started for it. A reload of the page picks it up.
 */
import { readStored, writeStored } from "@/lib/local-storage";

export interface PendingSignUp {
  email: string;
  lookupId: string | null;
  /** "No website", from when this page asked for it: the next step begins without one. The next step asks by itself now, so this page only keeps `false`. */
  plain: boolean;
  /** When the code was sent, ms since the epoch. A day later it is forgotten. */
  sentAt: number;
}

const KEY = "otterflo.onboarding.signup";
const DAY = 24 * 60 * 60 * 1000;

export function isPendingSignUp(value: unknown): value is PendingSignUp {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.email === "string" &&
    (item.lookupId === null || typeof item.lookupId === "string") &&
    typeof item.plain === "boolean" &&
    typeof item.sentAt === "number"
  );
}

export function readPendingSignUp(now = Date.now()): PendingSignUp | null {
  const pending = readStored<PendingSignUp | null>(KEY, null, (value): value is PendingSignUp | null => value === null || isPendingSignUp(value));
  if (!pending || now - pending.sentAt > DAY) return null;
  return pending;
}

export function writePendingSignUp(pending: PendingSignUp | null): void {
  writeStored(KEY, pending ?? undefined);
}
