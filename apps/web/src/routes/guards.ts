import type { QueryClient } from "@tanstack/react-query";
import { meQuery } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";

/** The signed-in person and their workspaces, or null without a session. Other failures throw. */
export async function loadMe(queryClient: QueryClient): Promise<Me | null> {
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
