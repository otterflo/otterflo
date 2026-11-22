import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Label } from "@otterflo/ui/components/label";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { authProvidersQuery, queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authClient } from "@/lib/auth/auth-client";
import { GoogleMark } from "@/features/auth/auth-layout";
import { AuthError, authCall, devicesSummary } from "./account";
import { InlineTextField, SettingsCard, SettingsPage, SettingsRow, SettingsSection, SkeletonRows } from "./settings-page";

const accountKeys = {
  accounts: ["account", "accounts"] as const,
  sessions: ["account", "sessions"] as const,
  session: ["account", "session"] as const,
};

const THEMES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

/**
 * W27, Account: the person's name and email, how they sign in (password, Google), the theme, and
 * the devices they're signed in on. All through the Better Auth client; the theme is the shell's.
 */
export function AccountPage() {
  const { me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const providers = useQuery(authProvidersQuery());
  const accounts = useQuery({ queryKey: accountKeys.accounts, queryFn: () => authCall(authClient.listAccounts()) });
  const hasPassword = accounts.data?.some((account) => account.providerId === "credential") ?? false;
  const google = accounts.data?.find((account) => account.providerId === "google") ?? null;
  const [changingPassword, setChangingPassword] = useState(false);

  return (
    <SettingsPage title="Account">
      <SettingsSection title="Profile">
        <SettingsCard>
          <SettingsRow label="Name" htmlFor="account-name" height={52}>
            <InlineTextField
              id="account-name"
              value={me.user.name}
              maxLength={80}
              autoComplete="name"
              validate={(next) => (!next ? "Enter your name." : null)}
              onSave={async (name) => {
                await authCall(authClient.updateUser({ name }));
                await queryClient.invalidateQueries({ queryKey: queryKeys.me });
                toast.success("Name saved");
              }}
            />
          </SettingsRow>
          <SettingsRow label="Email" description="You sign in with it" height={52}>
            <span className="truncate px-2.5 text-sm">{me.user.email}</span>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Sign-in">
        {accounts.isPending ? (
          <SkeletonRows rows={1} height="h-[52px]" />
        ) : (
          <SettingsCard>
            <SettingsRow
              label="Password"
              description={hasPassword ? undefined : "Not set. You sign in with Google."}
              icon={SquareLock02Icon}
              height={52}
              controlWidth="auto"
            >
              {hasPassword ? (
                <Button variant="outline" onClick={() => setChangingPassword(true)}>
                  Change password
                </Button>
              ) : null}
            </SettingsRow>
            {providers.data?.google ? <GoogleRow email={me.user.email} accountId={google?.id ?? null} /> : null}
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection title="Appearance">
        <SettingsCard>
          <ThemeRow />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Devices">
        <SettingsCard>
          <DevicesRow />
        </SettingsCard>
      </SettingsSection>

      <ChangePasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
    </SettingsPage>
  );
}

/** Google, shown when the server offers it: connected as the account's email, or not. */
function GoogleRow({ email, accountId }: { email: string; accountId: string | null }) {
  const linked = accountId !== null;
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const connect = useMutation({
    mutationFn: () => authCall(authClient.linkSocial({ provider: "google", callbackURL: window.location.href })),
    onError: (error) => setProblem(error.message),
  });
  const disconnect = useMutation({
    mutationFn: () => authCall(authClient.unlinkAccount({ accountId: accountId ?? "" })),
    onSuccess: () => {
      setProblem(null);
      toast.success("Google disconnected");
      void queryClient.invalidateQueries({ queryKey: accountKeys.accounts });
    },
    // Better Auth keeps the last way to sign in: its sentence says so.
    onError: (error) => setProblem(error.message),
  });

  return (
    <SettingsRow
      label="Google"
      // Linking needs the same email as the account (accountLinking), so it's the one shown.
      description={
        problem ? <span className="text-destructive">{problem}</span> : linked ? `Connected as ${email}` : "Not connected"
      }
      icon={
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
          <GoogleMark />
        </span>
      }
      height={52}
      controlWidth="auto"
    >
      {linked ? (
        <Button variant="ghost" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>
          Disconnect
        </Button>
      ) : (
        <Button variant="outline" loading={connect.isPending} onClick={() => connect.mutate()}>
          Connect
        </Button>
      )}
    </SettingsRow>
  );
}

/** Light, dark or system: the same per-device choice as the user menu's Theme. */
function ThemeRow() {
  const { theme = "system", setTheme } = useTheme();
  return (
    <SettingsRow label="Theme" labelId="theme-label" height={52} controlWidth="auto">
      <Tabs value={theme} onValueChange={(value) => setTheme(String(value))}>
        <TabsList aria-labelledby="theme-label">
          {THEMES.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </SettingsRow>
  );
}

/** How many devices are signed in, named from their browsers, and signing the others out. */
function DevicesRow() {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: accountKeys.sessions, queryFn: () => authCall(authClient.listSessions()) });
  const current = useQuery({ queryKey: accountKeys.session, queryFn: () => authCall(authClient.getSession()) });
  const signOutOthers = useMutation({
    mutationFn: () => authCall(authClient.revokeOtherSessions()),
    onSuccess: () => {
      toast.success("Signed out your other devices");
      void queryClient.invalidateQueries({ queryKey: accountKeys.sessions });
    },
    onError: (error) => toast.error("Couldn't sign out your other devices", { description: error.message }),
  });

  if (sessions.isPending || current.isPending) return <SkeletonRows rows={1} height="h-[52px]" />;
  const summary = devicesSummary(
    (sessions.data ?? []).map((session) => ({ id: session.id, userAgent: session.userAgent })),
    current.data?.session.id,
  );
  return (
    <SettingsRow label={summary.title} description={summary.detail} height={52} controlWidth="auto">
      <Button
        variant="outline"
        disabled={summary.others === 0}
        loading={signOutOthers.isPending}
        onClick={() => signOutOthers.mutate()}
      >
        Sign out other devices
      </Button>
    </SettingsRow>
  );
}

type PasswordErrors = Partial<Record<"current" | "next" | "form", string>>;

/** Change password: the current one, a new one, and whether to sign out other devices. */
function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const change = useMutation({
    mutationFn: () =>
      authCall(
        authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: signOutOthers }),
      ),
  });

  function reset() {
    setCurrent("");
    setNext("");
    setSignOutOthers(false);
    setErrors({});
  }

  async function submit() {
    const problems: PasswordErrors = {};
    if (!current) problems.current = "Enter your current password.";
    if (next.length < 8) problems.next = "Use at least 8 characters.";
    if (problems.current || problems.next) {
      setErrors(problems);
      return;
    }
    setErrors({});
    try {
      await change.mutateAsync();
      toast.success(signOutOthers ? "Password changed. Your other devices are signed out." : "Password changed");
      void queryClient.invalidateQueries({ queryKey: accountKeys.sessions });
      onOpenChange(false);
      reset();
    } catch (error) {
      const code = error instanceof AuthError ? error.code : undefined;
      const message = error instanceof Error ? error.message : "Couldn't change your password. Try again.";
      if (code === "INVALID_PASSWORD") setErrors({ current: "That isn't your current password." });
      else if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") setErrors({ next: message });
      else setErrors({ form: message });
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value);
        if (!value) reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>Use at least 8 characters.</DialogDescription>
        </DialogHeader>
        <form
          id="change-password"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-4"
        >
          <Field>
            <FieldLabel htmlFor="current-password">Current password</FieldLabel>
            <Input
              id="current-password"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={current}
              aria-invalid={errors.current ? true : undefined}
              onChange={(event) => {
                setCurrent(event.target.value);
                if (errors.current) setErrors((previous) => ({ ...previous, current: undefined }));
              }}
            />
            <FieldError>{errors.current}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={next}
              aria-invalid={errors.next ? true : undefined}
              onChange={(event) => {
                setNext(event.target.value);
                if (errors.next) setErrors((previous) => ({ ...previous, next: undefined }));
              }}
            />
            <FieldError>{errors.next}</FieldError>
          </Field>
          <div className="flex items-center gap-2">
            <Checkbox
              id="sign-out-others"
              checked={signOutOthers}
              onCheckedChange={(checked) => setSignOutOthers(checked === true)}
            />
            <Label htmlFor="sign-out-others" className="text-sm font-normal">
              Sign out other devices
            </Label>
          </div>
          {errors.form ? <FieldError>{errors.form}</FieldError> : null}
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" form="change-password" shortcut="mod+enter" loading={change.isPending}>
            Change password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
