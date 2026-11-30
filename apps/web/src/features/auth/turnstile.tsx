import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { capabilitiesQuery } from "@/features/onboarding/api";
import { loadTurnstile, TurnstileWidget, type ScriptHost } from "./turnstile-client";

/**
 * Cloudflare Turnstile for the forms that send a code or make an account (contracts/product-api.md,
 * "Turnstile"), when the server's capabilities carry a site key; otherwise nothing at all. `widget`
 * goes in the form (it stays unseen unless Cloudflare needs the person); `take()` gives the token
 * for one request, or null (off, or not ready yet: the API then says so).
 */
export function useTurnstile(): { widget: ReactNode; take: () => string | null } {
  const capabilities = useQuery(capabilitiesQuery());
  const siteKey = capabilities.data?.turnstile?.siteKey ?? null;
  // A callback ref: the form can leave and come back (an invite-only notice in between), and the widget with it.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const current = useRef<TurnstileWidget | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !container) return;
    let gone = false;
    setFailed(false);
    loadTurnstile(window as unknown as ScriptHost)
      .then((api) => {
        if (gone) return;
        current.current = new TurnstileWidget(api, container, siteKey);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      current.current?.remove();
      current.current = null;
    };
  }, [siteKey, container]);

  const take = useCallback(() => current.current?.take() ?? null, []);

  const widget = siteKey ? (
    <div className="flex flex-col items-center gap-1">
      <div ref={setContainer} className="flex justify-center empty:hidden" />
      {failed ? (
        <p className="text-center text-xs text-muted-foreground">
          The check that you're a person didn't load. Reload the page, or let challenges.cloudflare.com through a blocker.
        </p>
      ) : null}
    </div>
  ) : null;
  return { widget, take };
}
