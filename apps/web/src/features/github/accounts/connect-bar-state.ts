/*
 * Which pull request bar shows (contracts/github-accounts.md, "Web"), and its 30 days hidden on
 * this device after ×.
 */
import { isNumber, readStored, writeStored } from "@/lib/local-storage";
import type { GithubAccount } from "./types";

/** Until when (ms since the epoch) × hides the bar on this device. */
export const CONNECT_BAR_KEY = "otterflo.github.connect-bar";
export const CONNECT_BAR_HIDE_MS = 30 * 24 * 60 * 60 * 1000;

/** `connect`: "Comment and review as yourself"; `reconnect`: "Your GitHub sign-in ended"; null: no bar. */
export type ConnectBarVariant = "connect" | "reconnect";

/**
 * Nothing while the account loads, when sign-in isn't available here or when connected. Needing to
 * reconnect always shows (× doesn't hide it); not connected shows unless × hid it.
 */
export function connectBarVariant(account: GithubAccount | undefined, hiddenUntil: number, now: number): ConnectBarVariant | null {
  if (!account || !account.available) return null;
  const status = account.connection?.status;
  if (status === "active") return null;
  if (status === "needs_reconnect") return "reconnect";
  return hiddenUntil > now ? null : "connect";
}

export function readConnectBarHiddenUntil(): number {
  return readStored(CONNECT_BAR_KEY, 0, isNumber);
}

/** Hides the bar on this device for 30 days from `now`, and answers until when. */
export function hideConnectBar(now: number): number {
  const until = now + CONNECT_BAR_HIDE_MS;
  writeStored(CONNECT_BAR_KEY, until);
  return until;
}
