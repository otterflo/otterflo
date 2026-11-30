import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import type { Target } from "./links";

/**
 * Puts an address's readable part right once the page has loaded its item: a renamed file, chat,
 * task, project or team (contracts/web-addresses.md). It replaces the history entry instead of
 * adding one, and keeps the query. `target` is the item's address now, or null while it loads;
 * `canonical` says whether the address in the bar is already it.
 */
export function useCanonicalAddress(target: Target | null, canonical: boolean): void {
  const navigate = useNavigate();
  const key = target ? `${target.to}|${JSON.stringify(target.params ?? {})}` : null;
  useEffect(() => {
    if (!target || canonical) return;
    void navigate({ ...target, search: true, hash: true, replace: true });
    // Only a new target or address moves it.
  }, [key, canonical]);
}
