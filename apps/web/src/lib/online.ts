import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { env } from "@/env";

/*
 * Whether there is a way to the server, as far as the browser knows: the same answer the app's queries
 * go by, which wait while it says no. A server on this very computer needs no network.
 */

export function isOnThisComputer(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "[::1]";
}

const needsNetwork = !isOnThisComputer(env.apiUrl);

export const isOnline = (): boolean => !needsNetwork || onlineManager.isOnline();

/** Calls `changed` when a connection comes or goes. Returns the cleanup. */
export const onConnectionChange = (changed: () => void): (() => void) => onlineManager.subscribe(changed);

export const useOnline = (): boolean => useSyncExternalStore(onConnectionChange, isOnline, () => true);
