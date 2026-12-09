import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { toast } from "@otterflo/ui/components/sonner";
import { AlertCircleIcon, ArrowRight02Icon, Globe02Icon, HugeiconsIcon, InformationCircleIcon, Tick02Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { InviteOnlyNotice, isInviteOnly } from "@/features/auth/invite-only";
import { SocialButtons, signInErrorMessage, SignUpPage } from "@/features/auth/sign-in";
import { queryKeys } from "@/lib/api/queries";
import { capabilitiesQuery, lookupQuery, onboardingApi, onboardingKeys, sendCode, signInWithCode } from "./api";
import { addressKind, codeDigits, emailDomain, websiteDomain, websiteProblem } from "./email";
import { DashedArrow, StepIndicator } from "./frame";
import { LookupChecklist } from "./lookup-checklist";
import { readPendingSignUp, writePendingSignUp, type PendingSignUp } from "./pending-signup";
import type { StepProgress } from "./steps";
import { useTurnstile } from "@/features/auth/turnstile";

const SIGN_UP_PROGRESS: StepProgress = { current: "signup", completed: [], skipped: [] };

/** `/sign-up`: W54 when the API sends email codes, else the email and password form. */
export function SignUpRoute() {
  const capabilities = useQuery(capabilitiesQuery());
  if (capabilities.isPending) return <main className="min-h-svh bg-background" aria-busy="true" />;
  return capabilities.data?.emailCodes ? <OnboardingSignUpPage /> : <SignUpPage />;
}

/**
 * W54, "Create your workspace": Google or Microsoft, or a work email and the code sent to it. While the person
 * checks their inbox the right card shows the lookup reading their company's site: progress only,
 * since its findings are held until the code is checked. A personal address (W63) asks for the
 * company's website instead, or goes on without one.
 */
export function OnboardingSignUpPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as { error?: string; redirect?: string; via?: "google" | "microsoft" };
  // From an invite (/invite/:id): an account, then back to the invite. No workspace of their own, no lookup.
  const invite = search.redirect?.startsWith("/invite/") ? search.redirect : null;
  const capabilities = useQuery(capabilitiesQuery());
  const [pending, setPending] = useState<PendingSignUp | null>(() => readPendingSignUp());
  const [email, setEmail] = useState(pending?.email ?? "");
  const [code, setCode] = useState("");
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
  const sent = pending !== null && pending.email === email.trim().toLowerCase();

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
        invite ? Promise.resolve(null) : onboardingApi.startLookup({ email: address }).catch(() => null),
      ]);
      if (started) queryClient.setQueryData(onboardingKeys.lookup(started.id), started);
      remember({ email: address, lookupId: started?.id ?? null, plain: false, sentAt: Date.now() });
      setCode("");
    } catch (error) {
      if (isInviteOnly(error)) setRefused(address);
      else setErrors({ form: error instanceof Error ? error.message : "Couldn't send the code. Try again." });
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
      if (invite) {
        remember(null);
        void navigate({ href: invite });
      } else void navigate({ to: "/onboarding" });
    } catch (error) {
      if (isInviteOnly(error)) {
        setRefused(pending!.email);
        remember(null);
      } else setErrors({ code: error instanceof Error ? error.message : "That code didn't work." });
    } finally {
      setBusy(null);
    }
  }

  if (refused !== null) {
    return (
      <main className="flex min-h-svh flex-col items-center bg-background px-4 pb-16" style={{ paddingTop: "clamp(72px, 13.3vh, 120px)" }}>
        <div className="flex flex-col items-center gap-4.5 pb-7">
          <OtterMark size={36} title="Otterflo" />
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">Create your workspace</h1>
        </div>
        <div className="w-full max-w-95">
          <InviteOnlyNotice
            email={refused || null}
            waitlistUrl={capabilities.data?.signup?.waitlistUrl ?? null}
            onBack={() => {
              setRefused(null);
              setEmail("");
            }}
          />
        </div>
      </main>
    );
  }

  const personal = !invite && (kind === "personal" || lookup.data?.personal === true);
  const subtitle = invite
    ? "Use the address your invite went to."
    : personal && domain
      ? `${domain} is a personal address. Point us at your company instead.`
      : "Use your work email. We set up the rest.";
  const reading = lookup.data && lookup.data.status !== "needs_website" ? lookup.data : null;

  return (
    <main className="relative flex min-h-svh flex-col items-center bg-background px-4 pb-16" style={{ paddingTop: "clamp(72px, 13.3vh, 120px)" }}>
      {invite ? null : (
        <div className="absolute inset-x-0 top-6 flex justify-center overflow-x-auto px-4 max-sm:hidden">
          <StepIndicator progress={SIGN_UP_PROGRESS} />
        </div>
      )}
      <div className="flex flex-col items-center gap-4.5 pb-7">
        <OtterMark size={36} title="Otterflo" />
        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">{invite ? "Create your account" : "Create your workspace"}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <div className="flex w-full max-w-211 items-start justify-center max-lg:flex-col max-lg:items-center max-lg:gap-4">
        <div className="flex w-full max-w-95 shrink-0 flex-col items-center">
          <ShortcutScope page className="w-full">
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void (sent ? verify() : send());
              }}
              className="flex w-full flex-col gap-4 rounded-xl border border-foreground/10 bg-background p-5"
            >
              <SocialButtons redirect={invite ?? "/onboarding"} />
              {errors.form ? (
                <Alert variant="destructive" icon={<HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} aria-hidden />}>
                  <AlertDescription className="text-destructive">{errors.form}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="signup-email" className="text-sm">
                  {invite ? "Email" : "Work email"}
                </label>
                <div
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-lg border border-input bg-field pr-1.5 pl-3 transition-colors has-[input:focus-visible]:border-border-focus",
                    errors.email && "border-destructive",
                  )}
                >
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    autoFocus={!sent}
                    value={email}
                    placeholder="alex@acme.example"
                    aria-invalid={errors.email ? true : undefined}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (errors.email) setErrors((previous) => ({ ...previous, email: undefined }));
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                  />
                  {kind !== "invalid" && !invite ? (
                    <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-muted pr-1.5 pl-[5px] text-2xs font-medium">
                      <HugeiconsIcon
                        icon={kind === "work" ? Tick02Icon : InformationCircleIcon}
                        strokeWidth={2.25}
                        aria-hidden
                        className={cn("size-3", kind === "work" ? "text-success" : "text-muted-foreground")}
                      />
                      {kind === "work" ? "Work domain" : "Personal address"}
                    </span>
                  ) : null}
                </div>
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
                    void sendCode(pending!.email, turnstile.take())
                      .then(() => toast.success(`Sent a new code to ${pending!.email}`))
                      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Couldn't send a new code."))
                  }
                />
              ) : null}

              {turnstile.widget}
              <Button type="submit" size="lg" shortcut="mod+enter" className="w-full" loading={busy !== null}>
                {sent ? "Verify and continue" : "Email me a code"}
              </Button>
            </form>
          </ShortcutScope>
          <p className="pt-5 text-xs text-muted-foreground">
            Have an account?{" "}
            <Link to="/sign-in" search={{ redirect: invite ?? undefined }} className="font-medium text-link hover:underline">
              Sign in
            </Link>
          </p>
        </div>

        {invite ? null : <DashedArrow className="w-16 shrink-0 pt-32 pr-1.5 pl-2.5 max-lg:hidden" />}

        <div className={cn("flex w-full max-w-100 shrink-0", invite && "hidden")}>
          {reading ? (
            <LookupChecklist lookup={reading} domain={reading.domain ?? domain ?? "your site"} />
          ) : personal ? (
            <WebsiteCard
              email={pending?.email ?? null}
              personalDomain={domain}
              plain={pending?.plain ?? false}
              onLookup={(started) => {
                queryClient.setQueryData(onboardingKeys.lookup(started.id), started);
                remember({ ...pending!, lookupId: started.id, plain: false });
              }}
              onPlain={() => remember({ ...pending!, plain: true })}
            />
          ) : (
            <LookupChecklist lookup={null} domain={domain ?? "your site"} />
          )}
        </div>
      </div>
    </main>
  );
}

/** Six boxes over one real input, so paste, autofill and the keyboard all work. */
export function CodeField({ value, onChange, error, onResend }: { value: string; onChange: (value: string) => void; error?: string; onResend: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor="signup-code" className="text-sm">
          Code from your inbox
        </label>
        <button type="button" onClick={onResend} className="text-xs text-link outline-none hover:underline focus-visible:underline">
          Resend
        </button>
      </div>
      <div className="relative flex gap-1.5">
        {Array.from({ length: 6 }, (_, index) => {
          const caret = focused && index === Math.min(value.length, 5);
          return (
            <span
              key={index}
              aria-hidden
              className={cn(
                "flex h-9 min-w-0 flex-1 items-center justify-center rounded-lg border text-base font-medium transition-colors",
                caret ? "border-border-focus" : error ? "border-destructive" : "border-border",
              )}
            >
              {value[index] ?? (caret ? <span className="h-4.5 w-px animate-pulse bg-foreground motion-reduce:animate-none" /> : null)}
            </span>
          );
        })}
        <input
          ref={input}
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

/** W63: a personal address. The company's website, read the same way, or no website at all. */
export function WebsiteCard({
  email,
  personalDomain,
  plain,
  onLookup,
  onPlain,
}: {
  /** The address the code went to; null until it is sent (the card waits for it). */
  email: string | null;
  personalDomain: string | null;
  plain: boolean;
  onLookup: (lookup: import("./types").Lookup) => void;
  onPlain: () => void;
}) {
  const [website, setWebsite] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const typed = websiteDomain(website);
  const ready = email !== null;

  async function lookUp() {
    const issue = websiteProblem(website);
    if (issue) return setProblem(issue);
    setProblem(null);
    setBusy(true);
    try {
      onLookup(await onboardingApi.startLookup({ ...(email ? { email } : {}), website: typed! }));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn't read that site.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ShortcutScope className="flex w-full flex-col rounded-xl border border-foreground/10 bg-background">
      <div className="flex items-center gap-2.5 border-b border-border px-4 pt-3.5 pb-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
          <HugeiconsIcon icon={Globe02Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">What's your company's website?</span>
          <span className="text-xs text-muted-foreground">We read it the same way. Public pages only.</span>
        </div>
      </div>
      <div className="flex flex-col gap-3 px-4 pt-3.5 pb-4">
        <div
          className={cn(
            "flex h-8.5 items-center gap-0.5 rounded-lg border border-input bg-field pr-2 pl-2.5 transition-colors has-[input:focus-visible]:border-border-focus",
            problem && "border-destructive",
          )}
        >
          <span aria-hidden className="text-sm text-muted-foreground">
            https://
          </span>
          <input
            aria-label="Company website"
            value={website}
            placeholder="acme.example"
            autoComplete="url"
            onChange={(event) => {
              setWebsite(event.target.value);
              setProblem(null);
            }}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        {problem ? <FieldError>{problem}</FieldError> : null}
        <div aria-hidden className="flex flex-wrap items-center gap-2 text-xs">
          {personalDomain ? <span className="flex h-5.5 shrink-0 items-center rounded-sm bg-muted px-1.75 text-muted-foreground line-through">{personalDomain}</span> : null}
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} className="size-3.5 text-muted-foreground" />
          <span className="flex h-5.5 shrink-0 items-center rounded-sm bg-muted px-1.75 font-medium">{typed ?? "your site"}</span>
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} className="size-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">same 8 checks</span>
        </div>
        <div className="flex items-center gap-2 pt-1">
          <Button type="button" variant="ghost" size="lg" shortcut="escape" disabled={!ready || busy} aria-pressed={plain} onClick={onPlain}>
            {plain ? "No website, plain form next" : "No website"}
          </Button>
          <span className="flex-1" />
          <Button type="button" size="lg" shortcut="mod+enter" disabled={!ready} loading={busy} onClick={() => void lookUp()}>
            Look it up
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
        <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">
          {ready ? "No website: plain form, no domain-join, invites by email only." : "Get your code first, then point us at your site."}
        </p>
      </div>
    </ShortcutScope>
  );
}
