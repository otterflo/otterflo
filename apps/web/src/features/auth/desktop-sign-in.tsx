import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LaptopCheckIcon, LaptopIcon, Shield01Icon, StopWatchIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { capabilitiesQuery, sendCode, signInWithCode } from "@/features/onboarding/api";
import { addressKind } from "@/features/onboarding/email";
import { CodeField } from "@/features/onboarding/sign-up-page";
import { api } from "@/lib/api";
import { meQuery, queryKeys, useSignOut } from "@/lib/api/queries";
import type { User } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  canceledLink,
  codeLifetimeMs,
  desktopSignInPath,
  grantFailure,
  isFramed,
  readDesktopSignIn,
  signedInLink,
  type DesktopSignInRequest,
} from "./desktop-link";
import { FormAlert, PasswordSignInForm, returnedSignInError, SocialButtons } from "./sign-in";
import { useTurnstile } from "./turnstile";

/*
 * D10c, "Sign in on this Mac?" in the browser (contracts/desktop.md, "Signing in"). The desktop
 * app opens `/desktop/sign-in?challenge=&state=&device=`; the person signs in here as usual if they
 * aren't, then Continue makes a single-use code and sends the browser to `otterflo://signed-in`.
 * Nothing happens until they press Continue, and the browser never goes anywhere else.
 */

/** `/desktop/sign-in`: signed in or out, with or without a workspace. */
export function DesktopSignInPage() {
  // Read once from the address bar as it is, not from the router's parsed search, so the values
  // go back to the app exactly as it sent them.
  const [request] = useState(() => readDesktopSignIn(window.location.search));
  const [framed] = useState(() => isFramed());
  if (!request || framed) {
    return (
      <DesktopFrame>
        <ExpiredCard />
      </DesktopFrame>
    );
  }
  return <DesktopSignIn request={request} />;
}

type Step = { kind: "ask" } | { kind: "done"; link: string; expiresInMs: number } | { kind: "expired" } | { kind: "canceled" };

function DesktopSignIn({ request }: { request: DesktopSignInRequest }) {
  const queryClient = useQueryClient();
  const me = useQuery({ ...meQuery(), retry: false });
  const signOut = useSignOut();
  const [step, setStep] = useState<Step>({ kind: "ask" });
  const [error, setError] = useState<string | null>(null);

  const grant = useMutation({
    mutationFn: () => api.createDesktopGrant({ challenge: request.challenge, device: request.device }),
    onSuccess: (created) => {
      const link = signedInLink(created.code, request.state);
      setStep({ kind: "done", link, expiresInMs: codeLifetimeMs(created.expiresAt) });
      window.location.assign(link);
    },
    onError: (failed) => {
      const failure = grantFailure(failed);
      if (failure.kind === "expired") setStep({ kind: "expired" });
      else if (failure.kind === "signed-out") void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      else setError(failure.message);
    },
  });

  // The code works for 2 minutes; after that, "Open it" would hand the app a dead code.
  useEffect(() => {
    if (step.kind !== "done") return;
    const timer = setTimeout(() => setStep({ kind: "expired" }), step.expiresInMs);
    return () => clearTimeout(timer);
  }, [step]);

  if (step.kind === "expired") {
    return (
      <DesktopFrame>
        <ExpiredCard />
      </DesktopFrame>
    );
  }
  if (step.kind === "canceled") {
    return (
      <DesktopFrame>
        <StatusCard
          icon={<IconTile icon={LaptopIcon} className="bg-muted text-foreground" />}
          title="Sign-in canceled."
          subtitle="You can close this tab."
          footnote={<FootnoteWithIcon icon={LaptopIcon} text="In the Otterflo app, choose Sign in again." />}
        />
      </DesktopFrame>
    );
  }
  if (step.kind === "done") {
    return (
      <DesktopFrame>
        <DoneCard user={me.data?.user ?? null} device={request.device} link={step.link} />
      </DesktopFrame>
    );
  }

  if (me.isPending) return <DesktopFrame busy />;
  if (me.isError) {
    if (!isApiError(me.error, "unauthorized")) {
      return (
        <DesktopFrame>
          <div className={cn(CARD, "gap-4 p-6")}>
            <FormAlert message={me.error instanceof Error ? me.error.message : "Something went wrong. Try again."} />
            <Button variant="outline" size="lg" className="w-full" onClick={() => void me.refetch()}>
              Try again
            </Button>
          </div>
        </DesktopFrame>
      );
    }
    return (
      <DesktopFrame>
        <SignedOutCard request={request} onSignedIn={() => void queryClient.invalidateQueries({ queryKey: queryKeys.me })} />
      </DesktopFrame>
    );
  }

  const user = me.data.user;
  return (
    <DesktopFrame
      note={
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <p>Sign it out any time in Settings › Account › Devices.</p>
        </div>
      }
    >
      <section aria-labelledby="desktop-sign-in-title" className={cn(CARD, "gap-5 px-7 pt-7 pb-6")}>
        <div aria-hidden className="flex items-center justify-center gap-3.5">
          <PersonAvatar user={user} className="size-11" textClassName="text-[15px] leading-5" />
          <svg width="64" height="12" viewBox="0 0 64 12" className="shrink-0 text-border-focus">
            <path
              d="M2 6H58M53 1.5L58 6L53 10.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="3 3"
            />
          </svg>
          <IconTile icon={LaptopIcon} className="bg-muted text-foreground" />
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 id="desktop-sign-in-title" className="text-xl leading-[26px] font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">
            Sign in to Otterflo on {request.device}?
          </h1>
          <p className="text-sm text-muted-foreground">The app asked to sign in. It never sees your password.</p>
        </div>

        <div className="flex flex-col overflow-clip rounded-[10px] border border-border">
          <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-3.5">
            <PersonAvatar user={user} className="size-7.5" textClassName="text-2xs" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">{user.name || user.email}</span>
              <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </div>
            <button
              type="button"
              disabled={signOut.isPending || grant.isPending}
              onClick={() => {
                setError(null);
                signOut.mutate();
              }}
              className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50"
            >
              Not you? Use another account
            </button>
          </div>
          <div className="flex h-14 shrink-0 items-center gap-3 px-3.5">
            <span aria-hidden className="flex size-7.5 shrink-0 items-center justify-center rounded-md bg-muted">
              <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.75} className="size-4.25" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">{request.device}</span>
              <span className="text-xs text-muted-foreground">Otterflo app for Mac</span>
            </div>
          </div>
        </div>

        <FormAlert message={error ?? undefined} />

        <div className="flex gap-2">
          <Button
            variant="outline"
            size="lg"
            shortcut="escape"
            className="h-9 flex-1 rounded-md"
            disabled={grant.isPending}
            onClick={() => {
              setStep({ kind: "canceled" });
              window.location.assign(canceledLink(request.state));
            }}
          >
            Cancel
          </Button>
          <Button
            size="lg"
            shortcut="mod+enter"
            className="h-9 flex-1 rounded-md"
            loading={grant.isPending}
            onClick={() => {
              setError(null);
              grant.mutate();
            }}
          >
            Continue
          </Button>
        </div>
      </section>
    </DesktopFrame>
  );
}

/** The sign-in card's surface: 12px radius, a 1px line, the card fill. */
const CARD = "flex w-full flex-col rounded-xl border border-border bg-card text-card-foreground";

/** The page: the app icon above the card, centered, with an optional note below it. */
function DesktopFrame({ children, note, busy = false }: { children?: ReactNode; note?: ReactNode; busy?: boolean }) {
  return (
    <ShortcutScope page>
      <main aria-busy={busy || undefined} className="flex min-h-svh flex-col items-center justify-center gap-6 bg-background px-4 pt-10 pb-[60px]">
        <OtterMark variant="tile" size={40} title="Otterflo" />
        {busy ? null : <div className="flex w-full max-w-110 flex-col items-center">{children}</div>}
        {busy ? null : note}
      </main>
    </ShortcutScope>
  );
}

/** "For Alex's Mac": which device the sign-in is for. */
function DeviceChip({ device }: { device: string }) {
  return (
    <span className="flex h-6.5 max-w-full shrink-0 items-center gap-1.5 rounded-full bg-muted pr-2.5 pl-2 text-xs font-medium">
      <HugeiconsIcon icon={LaptopIcon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0" />
      <span className="truncate">For {device}</span>
    </span>
  );
}

/**
 * Signed out first (D10c, state 1): the usual sign-in, for this device. With email codes on (the
 * board), a code to the inbox; otherwise W01's email and password. Either comes back here.
 */
function SignedOutCard({ request, onSignedIn }: { request: DesktopSignInRequest; onSignedIn: () => void }) {
  const capabilities = useQuery(capabilitiesQuery());
  const back = desktopSignInPath(request);
  const header = (
    <div className="flex flex-col items-center gap-4">
      <DeviceChip device={request.device} />
      <h1 className="text-lg font-semibold">Sign in to Otterflo</h1>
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

/** Google or Microsoft, or a work email and the code sent to it (W54's way of signing in). */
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
      <form noValidate onSubmit={(event) => void submit(event)} className={cn(CARD, "gap-4 p-6")}>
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
            className="h-8.5"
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
        <Button type="submit" size="lg" shortcut="enter" className="h-8.5 w-full rounded-md" loading={busy}>
          {sent ? "Verify and continue" : "Email me a code"}
        </Button>
      </form>
    </ShortcutScope>
  );
}

/** Done (D10c, state 2): the browser handed the code to the app, which is opening. */
function DoneCard({ user, device, link }: { user: User | null; device: string; link: string }) {
  return (
    <StatusCard
      icon={
        <div aria-hidden className="flex items-center gap-3">
          {user ? <PersonAvatar user={user} className="size-10" textClassName="text-sm" /> : null}
          {user ? (
            <svg width="44" height="12" viewBox="0 0 44 12" className="shrink-0 text-success">
              <path d="M2 6H40" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          ) : null}
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[11px] bg-success/10 text-success">
            <HugeiconsIcon icon={LaptopCheckIcon} strokeWidth={1.6} className="size-5.5" />
          </span>
        </div>
      }
      title={<>You’re signed in on {device}.</>}
      subtitle="You can close this tab."
      footnote={
        <div className="flex items-center gap-2 text-xs">
          <svg viewBox="0 0 24 24" aria-hidden className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none">
            <circle cx="12" cy="12" r="9" fill="none" className="stroke-border" strokeWidth="2.5" />
            <path d="M12 3C16.97 3 21 7.03 21 12" fill="none" className="stroke-primary" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          <span role="status" className="text-muted-foreground">
            Opening Otterflo…
          </span>
          <button
            type="button"
            onClick={() => window.location.assign(link)}
            className="font-medium text-link outline-none hover:underline focus-visible:underline"
          >
            Didn’t open? Open it
          </button>
        </div>
      }
    />
  );
}

/** Expired (D10c, state 3): an old or used link, or one that isn't a sign-in link at all. */
function ExpiredCard() {
  return (
    <StatusCard
      icon={<IconTile icon={StopWatchIcon} className="bg-warning/10 text-warning" size="sm" />}
      title="This sign-in link expired."
      subtitle="Start again from the app."
      footnote={<FootnoteWithIcon icon={LaptopIcon} text="In the Otterflo app, choose Sign in again." />}
    />
  );
}

/** The done and expired cards: a picture, a title and a line, then a small note. */
function StatusCard({ icon, title, subtitle, footnote }: { icon: ReactNode; title: ReactNode; subtitle: string; footnote: ReactNode }) {
  return (
    <section className={cn(CARD, "items-center gap-3.5 px-6 py-8 text-center")}>
      {icon}
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-lg font-semibold [overflow-wrap:anywhere]">{title}</h1>
        <p className="text-sm leading-5 text-muted-foreground">{subtitle}</p>
      </div>
      <div className="pt-1">{footnote}</div>
    </section>
  );
}

function FootnoteWithIcon({ icon, text }: { icon: IconSvgElement; text: string }) {
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      {text}
    </p>
  );
}

/** A 44px square tile with a line icon: the Mac (24px icon), or the expired timer (22px). */
function IconTile({ icon, className, size = "md" }: { icon: IconSvgElement; className?: string; size?: "md" | "sm" }) {
  return (
    <span aria-hidden className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", className)}>
      <HugeiconsIcon icon={icon} strokeWidth={size === "md" ? 1.6 : 1.75} className={size === "md" ? "size-6" : "size-5.5"} />
    </span>
  );
}

/** The person: their picture, or their initials on the tint. */
function PersonAvatar({ user, className, textClassName }: { user: User; className?: string; textClassName?: string }) {
  return (
    <Avatar className={cn("after:hidden", className)}>
      {user.image ? <AvatarImage src={user.image} alt="" /> : null}
      <AvatarFallback className={cn("bg-tint font-semibold text-tint-foreground", textClassName)}>{initials(user.name || user.email)}</AvatarFallback>
    </Avatar>
  );
}
