import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { HugeiconsIcon, InformationCircleIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { afterSignIn, headedFor } from "@/features/auth/after-sign-in";
import { GuestFrame, SHEET, SHEET_BUTTON, SHEET_FIELD, SHEET_PADDING, SheetHead } from "@/features/auth/guest-frame";
import { InviteOnlyNotice, isInviteOnly } from "@/features/auth/invite-only";
import { FormAlert, SocialButtons, signInErrorMessage, SignUpPage } from "@/features/auth/sign-in";
import { queryKeys } from "@/lib/api/queries";
import { failureText } from "@/lib/http/failure-text";
import { workspaceUrlPrefix } from "@/lib/links";
import { loadMe } from "@/routes/guards";
import { capabilitiesQuery, lookupQuery, onboardingApi, onboardingKeys, sendCode, signInWithCode } from "./api";
import { addressKind, codeDigits, emailDomain } from "./email";
import { readPendingSignUp, writePendingSignUp, type PendingSignUp } from "./pending-signup";
import type { Lookup } from "./types";
import { useTurnstile } from "@/features/auth/turnstile";

/** `/sign-up`: an email and the code sent to it when the API sends codes, else the email and password form. */
export function SignUpRoute() {
  const capabilities = useQuery(capabilitiesQuery());
  if (capabilities.isPending) return <GuestFrame busy />;
  return capabilities.data?.emailCodes ? <OnboardingSignUpPage /> : <SignUpPage />;
}

/**
 * "Create your workspace": Google or Microsoft, or a work email, then the code sent to it on a page of its
 * own. While the person checks their inbox we read their company's site, and a line says so; what it found
 * is held until the code is checked. A personal address says nothing about a company: the next step asks
 * for its website.
 */
export function OnboardingSignUpPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as { error?: string; redirect?: string; via?: "google" | "microsoft" };
  // Headed for an invite or for a workspace's address: an account, then on to it. No workspace of their own, no lookup.
  const headed = headedFor(search.redirect);
  const invite = headed?.kind === "invitation";
  // Google and Microsoft bring them back here with a session, and the guard of this page sends them on.
  const comeBack = search.redirect ? `/sign-up?${new URLSearchParams({ redirect: search.redirect })}` : "/onboarding";
  const capabilities = useQuery(capabilitiesQuery());
  const [pending, setPending] = useState<PendingSignUp | null>(() => readPendingSignUp());
  const [email, setEmail] = useState(pending?.email ?? "");
  const [code, setCode] = useState("");
  // The code went to the wrong address: back to the first page, with that address to change.
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [errors, setErrors] = useState<{ email?: string; code?: string; form?: string }>(() => {
    const form = signInErrorMessage(search.error, search.via);
    return form ? { form } : {};
  });
  // Refused on an invite-only server (contracts/product-api.md, "Sign-ups"): the address, or "" for a Google or Microsoft account.
  const [refused, setRefused] = useState<string | null>(() => (isInviteOnly(search.error) ? "" : null));
  const lookup = useQuery(lookupQuery(pending?.lookupId ?? null));
  const turnstile = useTurnstile();

  const kind = addressKind(email);
  const domain = emailDomain(email);
  const sent = pending !== null && !changing;

  function remember(next: PendingSignUp | null) {
    setPending(next);
    writePendingSignUp(next);
  }

  async function send() {
    if (kind === "invalid") {
      setErrors({ email: "Enter your work email." });
      return;
    }
    const address = email.trim().toLowerCase();
    setErrors({});
    setBusy("send");
    try {
      // The code and the lookup go out together; the site is read while the person checks their inbox.
      const [, started] = await Promise.all([
        sendCode(address, turnstile.take()),
        headed ? Promise.resolve(null) : onboardingApi.startLookup({ email: address }).catch(() => null),
      ]);
      if (started) queryClient.setQueryData(onboardingKeys.lookup(started.id), started);
      remember({ email: address, lookupId: started?.id ?? null, plain: false, sentAt: Date.now() });
      setCode("");
      setChanging(false);
    } catch (error) {
      if (isInviteOnly(error)) setRefused(address);
      else setErrors({ form: failureText(error, "Couldn't send the code. Try again.") });
    } finally {
      setBusy(null);
    }
  }

  async function verify() {
    if (code.length !== 6) {
      setErrors({ code: "Type the six digits from the email." });
      return;
    }
    setErrors({});
    setBusy("verify");
    try {
      await signInWithCode(pending!.email, code);
      queryClient.removeQueries({ queryKey: queryKeys.me });
      void queryClient.invalidateQueries({ queryKey: onboardingKeys.resume });
      if (headed) remember(null);
      const me = await loadMe(queryClient).catch(() => null);
      void navigate({ href: me ? afterSignIn(me, search.redirect) : (search.redirect ?? "/onboarding") });
    } catch (error) {
      if (isInviteOnly(error)) {
        setRefused(pending!.email);
        remember(null);
      } else setErrors({ code: failureText(error, "That code didn't work.") });
    } finally {
      setBusy(null);
    }
  }

  const title = headed ? "Create your account" : "Create your workspace";
  if (refused !== null) {
    return (
      <GuestFrame title={title}>
        <InviteOnlyNotice
          email={refused || null}
          waitlistUrl={capabilities.data?.signup?.waitlistUrl ?? null}
          onBack={() => {
            setRefused(null);
            setEmail("");
          }}
        />
      </GuestFrame>
    );
  }

  const quiet = "font-medium text-link outline-none hover:underline focus-visible:underline";
  const why = invite
    ? "Use the address your invite went to."
    : headed?.kind === "workspace"
      ? `Then we take you to ${workspaceUrlPrefix()}${headed.slug}.`
      : kind === "personal" && domain
        ? `${domain} is a personal address. We ask for your company's website next.`
        : "Use your work email. We set up the rest.";
  return (
    <GuestFrame
      title={sent ? "Check your inbox" : title}
      line={
        sent ? (
          <>
            We sent six digits to <span className="font-medium text-foreground">{pending.email}</span>
          </>
        ) : (
          why
        )
      }
      footer={
        sent ? (
          <>
            Wrong address?{" "}
            <button
              type="button"
              className={quiet}
              onClick={() => {
                setErrors({});
                setChanging(true);
              }}
            >
              Use another email
            </button>
          </>
        ) : (
          <>
            Have an account?{" "}
            <Link to="/sign-in" search={{ redirect: search.redirect }} className={quiet}>
              Sign in
            </Link>
          </>
        )
      }
    >
      <ShortcutScope page className="w-full">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void (sent ? verify() : send());
          }}
          className={cn(SHEET, SHEET_PADDING, "gap-[18px]")}
        >
          <SheetHead />
          {sent ? (
            <CodeField
              value={code}
              error={errors.code}
              onChange={(next) => {
                setCode(next);
                if (errors.code) setErrors((previous) => ({ ...previous, code: undefined }));
              }}
            />
          ) : (
            <>
              <SocialButtons redirect={comeBack} />
              <FormAlert message={errors.form} />
              <Field className="gap-1.5" data-invalid={errors.email ? true : undefined}>
                <FieldLabel htmlFor="signup-email">{invite ? "Email" : "Work email"}</FieldLabel>
                <Input
                  id="signup-email"
                  className={SHEET_FIELD}
                  type="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  placeholder="alex@acme.example"
                  aria-invalid={errors.email ? true : undefined}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (errors.email) setErrors((previous) => ({ ...previous, email: undefined }));
                  }}
                />
                <FieldError>{errors.email}</FieldError>
              </Field>
            </>
          )}

          {turnstile.widget}
          <Button type="submit" size="page" shortcut="mod+enter" className={SHEET_BUTTON} loading={busy !== null}>
            {sent ? "Verify and continue" : "Email me a code"}
          </Button>
          {sent ? (
            <p className="text-center text-sm text-muted-foreground">
              Nothing there?{" "}
              <button
                type="button"
                className={quiet}
                onClick={() =>
                  void sendCode(pending.email, turnstile.take())
                    .then(() => toast.success(`Sent a new code to ${pending.email}`))
                    .catch((error: unknown) => toast.error(failureText(error, "Couldn't send a new code.")))
                }
              >
                Resend
              </button>
            </p>
          ) : null}
          {sent && !headed ? <ReadingLine lookup={lookup.data ?? null} /> : null}
        </form>
      </ShortcutScope>
    </GuestFrame>
  );
}

/** That we read their company's site while they look for the code, and how it went. What it found is on the next page. */
function ReadingLine({ lookup }: { lookup: Lookup | null }) {
  if (!lookup?.domain || lookup.status === "needs_website") return null;
  const running = lookup.status === "running";
  return (
    <p role="status" className="flex items-start justify-center gap-2 text-xs text-muted-foreground">
      <span className="flex h-[18px] shrink-0 items-center">
        {running ? <Spinner variant="current" className="size-3.5" /> : <HugeiconsIcon icon={lookup.status === "done" ? Tick02Icon : InformationCircleIcon} strokeWidth={2} aria-hidden className={cn("size-3.5", lookup.status === "done" && "text-success")} />}
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {running
          ? `Reading ${lookup.domain}, public pages only`
          : lookup.status === "done"
            ? `Read ${lookup.domain}. Nothing is applied until you confirm.`
            : `Couldn't read ${lookup.domain}. You fill in the basics instead.`}
      </span>
    </p>
  );
}

/** Six boxes over one real input, so paste, autofill and the keyboard all work. With `onResend` it has its label and Resend over it; without, the page around it says both. */
export function CodeField({ value, onChange, error, onResend }: { value: string; onChange: (value: string) => void; error?: string; onResend?: () => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <div className={onResend ? "flex items-center justify-between" : "sr-only"}>
        <label htmlFor="signup-code" className="text-sm font-medium">
          Code from your inbox
        </label>
        {onResend ? (
          <button type="button" onClick={onResend} className="text-sm font-medium text-link outline-none hover:underline focus-visible:underline">
            Resend
          </button>
        ) : null}
      </div>
      <div className="relative flex gap-2">
        {Array.from({ length: 6 }, (_, index) => {
          const caret = focused && index === Math.min(value.length, 5);
          return (
            <span
              key={index}
              aria-hidden
              className={cn(
                "flex h-13 min-w-0 flex-1 items-center justify-center rounded-[9px] border bg-field text-[20px] leading-6 font-medium transition-[border-color,box-shadow]",
                caret ? "border-primary shadow-[inset_0_0_0_0.5px_var(--primary)]" : error ? "border-destructive" : "border-input",
              )}
            >
              {value[index] ?? (caret ? <span className="h-5 w-px animate-pulse bg-foreground motion-reduce:animate-none" /> : null)}
            </span>
          );
        })}
        <input
          id="signup-code"
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={value}
          aria-invalid={error ? true : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => onChange(codeDigits(event.target.value))}
          className="absolute inset-0 size-full cursor-text opacity-0 outline-none"
        />
      </div>
      <FieldError>{error}</FieldError>
    </div>
  );
}
