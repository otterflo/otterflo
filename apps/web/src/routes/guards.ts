import type { QueryClient } from "@tanstack/react-query";
import { meQuery } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";

/** How long a "signed out" answer stands before a guard asks again: meQuery's staleTime. */
const SIGNED_OUT_FRESH_MS = 60_000;

/** The signed-in person and their workspaces, or null without a session. Other failures throw. */
export async function loadMe(queryClient: QueryClient): Promise<Me | null> {
  // A fresh "signed out" stands. Asking again would put the query back to pending (it has no data), and a page that
  // shows sign-in links (the invite page) would flash its spinner on every hover, as the router preloads the link's
  // route and runs this guard. Signing in removes the query (useSignIn, useSignUp, the email code) or refetches it
  // where it's shown (desktop sign-in, agent consent), so this never outlives a session. (An errored query is always
  // marked invalidated, so that flag can't tell.)
  const state = queryClient.getQueryState(meQuery().queryKey);
  if (
    state?.status === "error" &&
    isApiError(state.error, "unauthorized") &&
    Date.now() - state.errorUpdatedAt < SIGNED_OUT_FRESH_MS
  ) {
    return null;
  }
  try {
    return await queryClient.ensureQueryData(meQuery());
  } catch (error) {
    if (isApiError(error, "unauthorized")) return null;
    throw error;
  }
}

/** Only paths inside the app, so `?redirect=` can't send anyone to another site. */
export function safeRedirect(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : undefined;
}
