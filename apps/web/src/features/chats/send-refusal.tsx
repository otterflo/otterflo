import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Alert02Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { isApiError } from "@/lib/http/errors";

/*
 * A message the API refused to send, said in place above the composer, where the text waits to be
 * sent again: why, and what to do. An address not verified yet offers to send its email again
 * (contracts/product-api.md, "Verifying an address"). Budgets and the included AI have notes of
 * their own (features/spend); a run still going queues the message instead.
 */

export type SendRefusal = { kind: "unverified"; text: string } | { kind: "other"; text: string };

/** What the note says for a refusal. */
export function sendRefusalOf(error: unknown): SendRefusal {
  if (isApiError(error, "email_unverified")) return { kind: "unverified", text: "Verify your email to use agents." };
  const said = error instanceof Error && error.message ? error.message : "";
  return { kind: "other", text: said ? `Couldn't send it: ${said}` : "Couldn't send it. Try again." };
}

type Resend = { state: "idle" } | { state: "sending" } | { state: "sent" } | { state: "failed"; text: string };

/** Asks the API to send the signed-in person's verification email again. */
export async function resendVerification(email: string, callbackURL: string): Promise<void> {
  const result = await authClient.sendVerificationEmail({ email, callbackURL });
  if (result.error) throw new Error(authErrorMessage(result.error, "Couldn't send the email. Try again."));
}

/** What the resend part of the note says, by where it stands. */
export function resendText(resend: Resend, email: string): string | null {
  switch (resend.state) {
    case "sent":
      return `Sent to ${email}. Open the link in it, then send your message again.`;
    case "failed":
      return resend.text;
    default:
      return null;
  }
}

export function SendRefusalNote({
  refusal,
  email,
  onDismiss,
  className,
  resend: send = resendVerification,
}: {
  refusal: SendRefusal;
  /** The person's own address, where the verification email goes. */
  email: string;
  onDismiss: () => void;
  className?: string;
  /** Default: the API's resend; tests pass a fake. */
  resend?: (email: string, callbackURL: string) => Promise<void>;
}) {
  const [resend, setResend] = useState<Resend>({ state: "idle" });
  const after = resendText(resend, email);
  return (
    <div role="alert" className={cn("flex min-h-6 items-center gap-1.5 px-1 pb-2 text-xs", className)}>
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0 text-destructive" />
      <span className="min-w-0 flex-1">
        <span className="text-destructive">{refusal.text}</span>
        {refusal.kind === "unverified" ? (
          <>
            {" "}
            {resend.state === "sent" ? null : (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                loading={resend.state === "sending"}
                onClick={() => {
                  setResend({ state: "sending" });
                  const callbackURL = typeof window === "undefined" ? "/" : window.location.href;
                  send(email, callbackURL).then(
                    () => setResend({ state: "sent" }),
                    (error: unknown) => setResend({ state: "failed", text: error instanceof Error ? error.message : "Couldn't send the email. Try again." }),
                  );
                }}
              >
                Resend the email.
              </Button>
            )}
            {after ? <span className={cn("block", resend.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{after}</span> : null}
          </>
        ) : null}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" title="Dismiss" onClick={onDismiss} className="shrink-0">
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
      </Button>
    </div>
  );
}
