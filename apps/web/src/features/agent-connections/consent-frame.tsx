import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, PlugSocketIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_BUTTON, SHEET_FIELD, SHEET_PADDING } from "@/features/auth/guest-frame";
import { FormAlert, PasswordSignInForm, returnedSignInError, SocialButtons } from "@/features/auth/sign-in";
import { capabilitiesQuery, sendCode, signInWithCode } from "@/features/onboarding/api";
import { addressKind } from "@/features/onboarding/email";
import { CodeField } from "@/features/onboarding/sign-up-page";
import { useTurnstile } from "@/features/auth/turnstile";
import { AnyIcon, type AnyIconValue } from "@/features/icons/any-icon";

/*
 * The pieces of the pages where something outside asks to come in: the permission page, a computer's
 * sign-in, a server's code. One sheet in the middle, a status card for the ends, and the usual sign-in
 * for a signed-out person.
 */

/** The sheet: `SHEET` of ../auth/guest-frame.tsx, by the name these pages know. */
export const CARD = SHEET;

/** The page: one sheet in the middle, with an optional note under it. */
export function ConsentFrame({ children, note, busy = false }: { children?: ReactNode; note?: ReactNode; busy?: boolean }) {
  return (
    <ShortcutScope page>
      <GuestFrame width={480} busy={busy} footer={busy ? null : note}>
        {busy ? null : children}
      </GuestFrame>
    </ShortcutScope>
  );
}

/** A 44px square tile with a line icon. */
export function IconTile({ icon, className }: { icon: AnyIconValue; className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", className)}>
      <AnyIcon icon={icon} strokeWidth={1.6} className="size-5.5" />
    </span>
  );
}

/** The ends (done, canceled, expired, refused): a picture, a title and a line, then a small note. */
export function StatusCard({
  icon,
  title,
  subtitle,
  footnote,
}: {
  icon: ReactNode;
  title: ReactNode;
  subtitle: ReactNode;
  footnote?: ReactNode;
}) {
  return (
    <section className={cn(CARD, "items-center gap-3.5 px-6 py-8 text-center")}>
      {icon}
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-lg font-semibold [overflow-wrap:anywhere]">{title}</h1>
        <p className="text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</p>
      </div>
      {footnote ? <div className="pt-1">{footnote}</div> : null}
    </section>
  );
}

export function Footnote({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Signed out: the usual sign-in, then back to this page with the same query (Better Auth sends a
 * signed-out person here, as its login page). Email codes when the API sends them, else email and
 * password; Google comes back here too.
 */
export function SignInCard({ back, onSignedIn }: { back: string; onSignedIn: () => void }) {
  const capabilities = useQuery(capabilitiesQuery());
  const header = (
    <div className="flex flex-col items-center gap-4">
      <span className="flex h-6.5 max-w-full shrink-0 items-center gap-1.5 rounded-full bg-muted pr-2.5 pl-2 text-xs font-medium">
        <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0" />
        <span className="truncate">An agent is signing in</span>
      </span>
      <div className="flex flex-col items-center gap-1 text-center">
        <h1 className="text-lg font-semibold">Sign in to Otterflo</h1>
        <p className="text-sm text-muted-foreground">Then choose whether it can work as you.</p>
      </div>
    </div>
  );
  if (capabilities.isPending) return <div aria-busy="true" className={cn(CARD, "h-75")} />;
  if (capabilities.data?.emailCodes) return <CodeSignInCard header={header} redirect={back} onSignedIn={onSignedIn} />;
  return (
    <ShortcutScope className="w-full">
      <PasswordSignInForm redirect={back} header={header} formError={returnedSignInError()} onSignedIn={onSignedIn} />
    </ShortcutScope>
  );
}

/** Google, or a work email and the code sent to it. */
function CodeSignInCard({ header, redirect, onSignedIn }: { header: ReactNode; redirect: string; onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; code?: string; form?: string }>(() => {
    const form = returnedSignInError();
    return form ? { form } : {};
  });
  const turnstile = useTurnstile();
  const address = email.trim().toLowerCase();
  const sent = sentTo !== null && sentTo === address;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!sent) {
      if (addressKind(email) === "invalid") return setErrors({ email: "Enter your work email." });
      setErrors({});
      setBusy(true);
      try {
        await sendCode(address, turnstile.take());
        setSentTo(address);
        setCode("");
      } catch (error) {
        setErrors({ form: error instanceof Error ? error.message : "Couldn't send the code. Try again." });
      } finally {
        setBusy(false);
      }
      return;
    }
    if (code.length !== 6) return setErrors({ code: "Type the six digits from the email." });
    setErrors({});
    setBusy(true);
    try {
      await signInWithCode(address, code);
      onSignedIn();
    } catch (error) {
      setErrors({ code: error instanceof Error ? error.message : "That code didn't work." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ShortcutScope className="w-full">
      <form noValidate onSubmit={(event) => void submit(event)} className={cn(CARD, SHEET_PADDING, "gap-4")}>
        {header}
        <SocialButtons redirect={redirect} />
        <FormAlert message={errors.form} />
        <div className="flex flex-col gap-1.5">
          <Input
            type="email"
            autoComplete="email"
            autoFocus={!sent}
            aria-label="Work email"
            placeholder="Work email"
            value={email}
            aria-invalid={errors.email ? true : undefined}
            onChange={(event) => {
              setEmail(event.target.value);
              if (errors.email) setErrors((previous) => ({ ...previous, email: undefined }));
            }}
            className={SHEET_FIELD}
          />
          <FieldError>{errors.email}</FieldError>
        </div>
        {sent ? (
          <CodeField
            value={code}
            error={errors.code}
            onChange={(next) => {
              setCode(next);
              if (errors.code) setErrors((previous) => ({ ...previous, code: undefined }));
            }}
            onResend={() =>
              void sendCode(address, turnstile.take())
                .then(() => toast.success(`Sent a new code to ${address}`))
                .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Couldn't send a new code."))
            }
          />
        ) : null}
        {turnstile.widget}
        <Button type="submit" size="page" shortcut="enter" className={SHEET_BUTTON} loading={busy}>
          {sent ? "Verify and continue" : "Email me a code"}
        </Button>
      </form>
    </ShortcutScope>
  );
}
