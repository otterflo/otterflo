/*
 * The words and rules for agent connections, on the consent page and in Settings
 * (contracts/agents-anywhere.md, "The consent page", "Connected agents").
 */
import { dayLabel } from "@/features/settings/format";
import type { ClientKind, ConnectionMode } from "./types";

/** The device rules the API checks: trimmed, 1 to 64 characters, no control characters. */
export function cleanDevice(value: string): string | null {
  const name = value.trim();
  const characters = [...name];
  if (characters.length < 1 || characters.length > 64) return null;
  if (characters.some((character) => /[\p{Cc}\u202A-\u202E\u2066-\u2069\u2028\u2029]/u.test(character))) return null;
  return name;
}

/** "Claude Code on Alex's Mac", or the agent alone without a device. */
export function connectionName(agent: string, device: string | null): string {
  return device ? `${agent} on ${device}` : agent;
}

/**
 * Where a client comes from, in the consent page's words: `trusted` when the Otterflo app made it,
 * and `returnsTo`, where it calls back, when the line doesn't already say (always shown).
 */
export function sourceLine(client: {
  name: string;
  kind: ClientKind;
  host: string | null;
  redirectHost: string | null;
  madeByAppOn: string | null;
}): { text: string; trusted: boolean; returnsTo: string | null } {
  const returnsTo = client.redirectHost;
  if (client.kind === "app" && client.madeByAppOn) {
    return { text: `Set up by the Otterflo app on ${client.madeByAppOn}`, trusted: true, returnsTo };
  }
  // A metadata document's host, else a redirect that leaves this computer.
  const from = [client.kind === "metadata" ? client.host : null, returnsTo, client.host].find(
    (host): host is string => Boolean(host) && !isLoopback(host!),
  );
  if (from) return { text: `It calls itself ${client.name} · from ${from}`, trusted: false, returnsTo: returnsTo === from ? null : returnsTo };
  const where = returnsTo ? ` (${returnsTo})` : "";
  return { text: `It calls itself ${client.name} · signing in on this computer${where}`, trusted: false, returnsTo: null };
}

/** `localhost:47312`, `127.0.0.1:47312`, `[::1]:47312`: an agent's own callback on this computer. */
function isLoopback(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
}

/** Settings' words for how a connection was set up: by the app, from a site, or by the agent on its own. */
export function setUpLine(kind: ClientKind, host: string | null): string {
  if (kind === "app") return "By the Otterflo app";
  return host && !isLoopback(host) ? `Signed in from ${host}` : "Signed in by the agent itself";
}

const MODE_ORDER: readonly ConnectionMode[] = ["ask_before_changes", "accept_edits", "auto", "full_access"];

/** Whether a mode is above the workspace's highest (`maxRunMode`). */
export function aboveCap(mode: ConnectionMode, cap: ConnectionMode | null | undefined): boolean {
  return cap ? MODE_ORDER.indexOf(mode) > MODE_ORDER.indexOf(cap) : false;
}

/** "Connected today", "Connected yesterday", "Connected on Mon", "Connected on Nov 3". */
export function connectedLabel(iso: string, now: Date = new Date()): string {
  const day = dayLabel(iso, now);
  return day === "Today" || day === "Yesterday" ? `Connected ${day.toLowerCase()}` : `Connected on ${day}`;
}
