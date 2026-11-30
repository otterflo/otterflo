import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { AlertCircleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { authProvidersQuery, useGoogleSignIn, useSignIn, useSignUp } from "@/lib/api/queries";
import { capabilitiesQuery } from "@/features/onboarding/api";
import { AuthCard, AuthLayout, GoogleMark, OrDivider } from "./auth-layout";
import { InviteOnlyNotice, isInviteOnly } from "./invite-only";
import { useTurnstile } from "./turnstile";

interface AuthSearch {
  redirect?: string;
  /** Better Auth's code from a Google sign-in that didn't finish. */
  error?: string;
}

/** What a Google sign-in that came back with `?error=` says, other than the invite-only refusal. */
export function googleErrorMessage(error: string | undefined): string | undefined {
  if (!error || isInviteOnly(error)) return undefined;
  return error === "access_denied" ? undefined : "Google sign-in didn't finish. Try again, or use your email.";
}

type Errors = Partial<Record<"name" | "email" | "password" | "form", string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

/** Field errors from Better Auth's codes; anything else goes above the form. */
function errorsFrom(error: unknown): Errors {
  const code = (error as { code?: string } | null)?.code;
  const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG":
      return { password: message };
    case "INVALID_EMAIL":
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return { email: message };
    default:
      return { form: message };
  }
}

export function GoogleButton({ redirect }: { redirect?: string }) {
  const providers = useQuery(authProvidersQuery());
  const google = useGoogleSignIn();
  if (!providers.data?.google) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full gap-2.5"
        loading={google.isPending}
        onClick={() => google.mutate(`${window.location.origin}${redirect ?? "/"}`)}
      >
        <GoogleMark />
        Continue with Google
      </Button>
      <OrDivider />
    </>
  );
}

export function FormAlert({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" icon={<HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} aria-hidden />}>
      <AlertDescription className="text-destructive">{message}</AlertDescription>
    </Alert>
  );
}

/** W01: sign in with email and password, or Google when the API has it on. */
export function SignInPage() {
  const search = useSearch({ strict: false }) as AuthSearch;
  // Accounts made with an email code have no password: they sign in with a code (contracts/onboarding.md).
  const codes = useQuery(capabilitiesQuery());
  const navigate = useNavigate();
  // Google with an address that has no account, on an invite-only server.
  if (isInviteOnly(search.error)) {
    return (
      <AuthLayout title="Sign in to Otterflo">
        <InviteOnlyNotice waitlistUrl={codes.data?.signup?.waitlistUrl ?? null} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Sign in to Otterflo"
      footer={
        <>
          {codes.data?.emailCodes ? "New, or no password?" : "New to Otterflo?"}{" "}
          <Link to="/sign-up" search={{ redirect: search.redirect }} className="font-medium text-link hover:underline">
            {codes.data?.emailCodes ? "Use an email code" : "Create an account"}
          </Link>
        </>
      }
    >
      <ShortcutScope page className="w-full">
        <PasswordSignInForm redirect={search.redirect} formError={googleErrorMessage(search.error)} onSignedIn={() => void navigate({ href: search.redirect ?? "/" })} />
      </ShortcutScope>
    </AuthLayout>
  );
}

/**
 * W01's card: Google, then email and password. `redirect` is where Google comes back to (a path in
 * the app); `header` goes first in the card (the desktop sign-in's "For Alex's Mac" chip and title).
 */
export function PasswordSignInForm({
  redirect,
  header,
  formError,
  onSignedIn,
}: {
  redirect?: string;
  header?: ReactNode;
  /** Shown above the form until the person tries again: a Google sign-in that didn't finish. */
  formError?: string;
  onSignedIn: () => void;
}) {
  const signIn = useSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>(() => (formError ? { form: formError } : {}));

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Errors = {};
    if (!EMAIL.test(email.trim())) next.email = "Enter your email address.";
    if (!password) next.password = "Enter your password.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    signIn.mutate(
      { email: email.trim(), password },
      {
        onSuccess: () => onSignedIn(),
        onError: (error) => setErrors(errorsFrom(error)),
      },
    );
  }

  return (
    <form noValidate onSubmit={submit}>
      <AuthCard>
        {header}
        <GoogleButton redirect={redirect} />
        <FormAlert message={errors.form} />
        <Field className="gap-1.5" data-invalid={errors.email ? true : undefined}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            aria-invalid={errors.email ? true : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          <FieldError>{errors.email}</FieldError>
        </Field>
        <Field className="gap-1.5">
          <div className="flex items-center justify-between">
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Link
              to="/forgot-password"
              search={{ email: email.trim() || undefined }}
              className="text-sm font-medium text-link hover:underline focus-visible:underline focus-visible:outline-none"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={errors.password ? true : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          <FieldError>{errors.password}</FieldError>
        </Field>
        <Button type="submit" size="lg" shortcut="mod+enter" className="mt-1 w-full" loading={signIn.isPending}>
          Sign in
        </Button>
      </AuthCard>
    </form>
  );
}

/** Creating an account: name, email and password, or Google. Then the workspace (W02). */
export function SignUpPage() {
  const search = useSearch({ strict: false }) as AuthSearch;
  const navigate = useNavigate();
  const signUp = useSignUp();
  const capabilities = useQuery(capabilitiesQuery());
  const turnstile = useTurnstile();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>(() => {
    const form = googleErrorMessage(search.error);
    return form ? { form } : {};
  });
  // Refused on an invite-only server: the address typed, or "" for a Google account.
  const [refused, setRefused] = useState<string | null>(() => (isInviteOnly(search.error) ? "" : null));

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Errors = {};
    if (!name.trim()) next.name = "Enter your name.";
    if (!EMAIL.test(email.trim())) next.email = "Enter a valid email address.";
    if (password.length < MIN_PASSWORD) next.password = `Use at least ${MIN_PASSWORD} characters.`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    signUp.mutate(
      { name: name.trim(), email: email.trim(), password, turnstileToken: turnstile.take() },
      {
        onSuccess: () => void navigate({ href: search.redirect ?? "/" }),
        onError: (error) => (isInviteOnly(error) ? setRefused(email.trim().toLowerCase()) : setErrors(errorsFrom(error))),
      },
    );
  }

  if (refused !== null) {
    return (
      <AuthLayout title="Create your account">
        <InviteOnlyNotice email={refused || null} waitlistUrl={capabilities.data?.signup?.waitlistUrl ?? null} onBack={() => setRefused(null)} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      footer={
        <>
          Already have an account?{" "}
          <Link to="/sign-in" search={{ redirect: search.redirect }} className="font-medium text-link hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <ShortcutScope page className="w-full">
        <form noValidate onSubmit={submit}>
          <AuthCard>
            <GoogleButton redirect={search.redirect} />
            <FormAlert message={errors.form} />
            <Field className="gap-1.5">
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <Input
                id="name"
                autoComplete="name"
                autoFocus
                value={name}
                aria-invalid={errors.name ? true : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError>{errors.name}</FieldError>
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="email">Work email</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                aria-invalid={errors.email ? true : undefined}
                onChange={(event) => setEmail(event.target.value)}
              />
              <FieldError>{errors.email}</FieldError>
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                aria-invalid={errors.password ? true : undefined}
                onChange={(event) => setPassword(event.target.value)}
              />
              {errors.password ? (
                <FieldError>{errors.password}</FieldError>
              ) : (
                <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters</p>
              )}
            </Field>
            {turnstile.widget}
            <Button type="submit" size="lg" shortcut="mod+enter" className="mt-1 w-full" loading={signUp.isPending}>
              Create account
            </Button>
          </AuthCard>
        </form>
      </ShortcutScope>
    </AuthLayout>
  );
}
