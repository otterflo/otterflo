import { isDesktop } from "@/features/desktop/bridge";
import { authClient, authErrorMessage } from "./auth-client";

/**
 * Signs this browser out. In the Otterflo app it does nothing: the session there is the app's, its
 * drives and folders sync with it, and only the app's own menu ends it (features/desktop/account-menu.tsx).
 * Whoever goes on to `/sign-in` comes to the app's first page, where another account can be added.
 */
export async function signOutHere(): Promise<void> {
  if (isDesktop()) return;
  const result = await authClient.signOut();
  if (result.error) throw Object.assign(new Error(authErrorMessage(result.error)), { code: result.error.code });
}
