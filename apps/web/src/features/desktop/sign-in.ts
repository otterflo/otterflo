/**
 * Adding an account through the browser (contracts/desktop.md, "Signing in"), the same way from
 * every place that offers it. Cancel on the browser page is a choice, not an error: it ends
 * quietly with "Sign-in canceled." A sign-in replaced by a newer one says nothing.
 */
import { toast } from "@otterflo/ui/components/sonner";
import { bridgeErrorCode, bridgeErrorMessage, type DesktopAccount, type OtterfloDesktop } from "./bridge";

export const SIGN_IN_TOAST = "desktop-sign-in";

export type SignInOutcome = { kind: "added"; account: DesktopAccount } | { kind: "canceled" } | { kind: "replaced" } | { kind: "failed"; message: string };

/** What a finished `addAccount()` means for the person. */
export function signInOutcome(result: { account: DesktopAccount | null } | { error: unknown }): SignInOutcome {
  if ("error" in result) {
    if (bridgeErrorCode(result.error) === "replaced") return { kind: "replaced" };
    return { kind: "failed", message: bridgeErrorMessage(result.error, "Signing in didn’t finish. Try again.") };
  }
  return result.account ? { kind: "added", account: result.account } : { kind: "canceled" };
}

/** Opens the browser to sign in, says what happened, and gives the account when one was added. */
export async function addAccount(bridge: OtterfloDesktop, options: { announce?: boolean } = {}): Promise<DesktopAccount | null> {
  if (options.announce) toast("Finish signing in in your browser.", { id: SIGN_IN_TOAST });
  let outcome: SignInOutcome;
  try {
    outcome = signInOutcome({ account: await bridge.addAccount() });
  } catch (error) {
    outcome = signInOutcome({ error });
  }
  switch (outcome.kind) {
    case "added":
      toast.dismiss(SIGN_IN_TOAST);
      return outcome.account;
    case "canceled":
      toast("Sign-in canceled.", { id: SIGN_IN_TOAST });
      return null;
    case "replaced":
      return null;
    case "failed":
      toast.error(outcome.message, { id: SIGN_IN_TOAST });
      return null;
  }
}
