/**
 * What the sign-up page keeps on this device until the code is checked: the address the code
 * went to, the lookup started for it, and whether the person chose "No website". A reload of
 * W54 picks it up; the signed-in onboarding reads `plain` once and forgets it.
 */
import { readStored, writeStored } from "@/lib/local-storage";

export interface PendingSignUp {
  email: string;
  lookupId: string | null;
  /** "No website" (W63): the plain form comes next. */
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
