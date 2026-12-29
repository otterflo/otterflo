import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ArrowUpRight01Icon, HugeiconsIcon, MailLock02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { SHEET, SHEET_BUTTON, SHEET_PADDING, SheetHead } from "./guest-frame";

/** Better Auth's code for a refused sign-up on an invite-only server (contracts/product-api.md, "Sign-ups"). */
export const INVITE_ONLY_CODE = "SIGNUP_INVITE_ONLY";

/** Whether an error, or a Google sign-in's `?error=`, is the invite-only refusal. */
export function isInviteOnly(error: unknown): boolean {
  if (typeof error === "string") return error.toUpperCase() === INVITE_ONLY_CODE;
  return (error as { code?: unknown } | null)?.code === INVITE_ONLY_CODE;
}

/** The waitlist's address as people read it: `otterflo.com/waitlist`. */
export function readableUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

/**
 * What a refused sign-up sees on an invite-only server: why, the waitlist when the server has one,
 * and the ways in that still work (an invitation's link, signing in).
 */
export function InviteOnlyNotice({ email, waitlistUrl, onBack }: { email?: string | null; waitlistUrl: string | null; onBack?: () => void }) {
  return (
    <div role="status" className={cn(SHEET, SHEET_PADDING, "gap-[18px]")}>
      <SheetHead />
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
          <HugeiconsIcon icon={MailLock02Icon} strokeWidth={1.5} aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-sm font-semibold">Otterflo is invite-only for now</h2>
          <p className="text-sm text-muted-foreground">
            {email ? (
              <>
                <span className="font-medium text-foreground">{email}</span> isn't on the list yet.{" "}
              </>
            ) : null}
            {waitlistUrl ? "Join the waitlist and we'll let you know when there's room." : "Ask someone who uses this server to invite you."}
          </p>
        </div>
      </div>
      {waitlistUrl ? (
        <a href={waitlistUrl} target="_blank" rel="noreferrer" className={cn(buttonVariants({ size: "page" }), SHEET_BUTTON, "gap-1.5")}>
          Join the waitlist at {readableUrl(waitlistUrl)}
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" />
        </a>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Invited already? Open the link in your invitation email. Have an account?{" "}
        <Link to="/sign-in" search={{ redirect: undefined }} className="font-medium text-link hover:underline">
          Sign in
        </Link>
        {onBack ? (
          <>
            {" "}or{" "}
            <button type="button" onClick={onBack} className="font-medium text-link outline-none hover:underline focus-visible:underline">
              use another email
            </button>
          </>
        ) : null}
        .
      </p>
    </div>
  );
}
