import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { AuthCard } from "./auth-layout";
import { GuestFrame, SHEET_BUTTON, SHEET_FIELD } from "./guest-frame";
import { MIN_PASSWORD } from "./sign-in";

async function call<T>(promise: Promise<{ data: T; error: null } | { data: null; error: { code?: string; message?: string } }>) {
  const result = await promise;
  if (result.error) throw Object.assign(new Error(authErrorMessage(result.error)), { code: result.error.code });
  return result.data as T;
}

/** "Forgot password?": an email with a link to choose a new one. */
export function ForgotPasswordPage() {
  const search = useSearch({ strict: false }) as { email?: string };
  const [email, setEmail] = useState(search.email ?? "");
  const [error, setError] = useState<string | null>(null);
  const request = useMutation({
    mutationFn: (address: string) =>
      call(authClient.requestPasswordReset({ email: address, redirectTo: `${window.location.origin}/reset-password` })),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim().includes("@")) {
      setError("Enter your email address.");
      return;
    }
    setError(null);
    request.mutate(email.trim(), { onError: (failure) => setError(failure.message) });
  }

  return (
    <GuestFrame
      title="Reset your password"
      footer={
        <Link to="/sign-in" search={{}} className="font-medium text-link hover:underline">
          Back to sign in
        </Link>
      }
    >
      <ShortcutScope page className="w-full">
        <form noValidate onSubmit={submit}>
          <AuthCard>
            {request.isSuccess ? (
              <p className="text-sm">
                If an account uses <span className="font-medium">{email.trim()}</span>, a link to choose a new password is on
                its way.
              </p>
            ) : (
              <>
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="email">Email</FieldLabel>
                  <Input
                    id="email"
                    className={SHEET_FIELD}
                    type="email"
                    autoComplete="email"
                    autoFocus
                    value={email}
                    aria-invalid={error ? true : undefined}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                  <FieldError>{error}</FieldError>
                </Field>
                <Button type="submit" size="page" shortcut="mod+enter" className={SHEET_BUTTON} loading={request.isPending}>
                  Email me a link
                </Button>
              </>
            )}
          </AuthCard>
        </form>
      </ShortcutScope>
    </GuestFrame>
  );
}

/** The link from the email: choose a new password. */
export function ResetPasswordPage() {
  const search = useSearch({ strict: false }) as { token?: string; error?: string };
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: (newPassword: string) => call(authClient.resetPassword({ newPassword, token: search.token ?? "" })),
  });
  const expired = !search.token || search.error === "INVALID_TOKEN";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setError(null);
    reset.mutate(password, {
      onSuccess: () => {
        toast.success("Password changed. Sign in with the new one.");
        void navigate({ to: "/sign-in", search: {} });
      },
      onError: (failure) => setError(failure.message),
    });
  }

  return (
    <GuestFrame title="Choose a new password">
      <ShortcutScope page className="w-full">
        <form noValidate onSubmit={submit}>
          <AuthCard>
            {expired ? (
              <>
                <p className="text-sm">This link has expired or was already used.</p>
                <Link to="/forgot-password" search={{}} className="text-sm font-medium text-link hover:underline">
                  Ask for a new link
                </Link>
              </>
            ) : (
              <>
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="password">New password</FieldLabel>
                  <Input
                    id="password"
                    className={SHEET_FIELD}
                    type="password"
                    autoComplete="new-password"
                    autoFocus
                    value={password}
                    aria-invalid={error ? true : undefined}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  {error ? <FieldError>{error}</FieldError> : <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters</p>}
                </Field>
                <Button type="submit" size="page" shortcut="mod+enter" className={SHEET_BUTTON} loading={reset.isPending}>
                  Set password
                </Button>
              </>
            )}
          </AuthCard>
        </form>
      </ShortcutScope>
    </GuestFrame>
  );
}
