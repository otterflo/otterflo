import { useRouter, useSearch, type AnyRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { AskSearch } from "@/features/home/ask";

/**
 * Hears of each move to the address the app already has. New leads to Home's own page (`?ask=1`), and
 * from there nothing changes: without this, pressing it once more would do nothing.
 */
export function whenAskedAgain(router: Pick<AnyRouter, "subscribe">, onAsk: () => void): () => void {
  return router.subscribe("onResolved", ({ hrefChanged }) => {
    if (!hrefChanged) onAsk();
  });
}

/** How often somebody has opened the page they were on already. */
export function useOpenedAgain(): number {
  const router = useRouter();
  const [again, setAgain] = useState(0);
  useEffect(() => whenAskedAgain(router, () => setAgain((times) => times + 1)), [router]);
  return again;
}

/** For the message box's `autoFocus`: 0 while nobody asked for it, and another number each time somebody does. */
export function useAsked(): number {
  const { ask = false } = useSearch({ strict: false }) as AskSearch;
  const again = useOpenedAgain();
  return ask ? again + 1 : 0;
}
