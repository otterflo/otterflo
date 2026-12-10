import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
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
import { Switch } from "@otterflo/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { api } from "@/lib/api";
import { authProvidersQuery, queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authClient } from "@/lib/auth/auth-client";
import { GoogleMark, MicrosoftMark } from "@/features/auth/auth-layout";
import { DesktopAppLinks, GetDesktopAppButton, useDesktopAppOffer } from "@/features/desktop/get-mac-app";
import { EffortSelect } from "@/features/chats/effort-select";
import { ColorThemeRow } from "./color-theme-picker";
import { meSettingsKey, meSettingsQuery, saveMeSettings, type MeSettings, type MeSettingsInput } from "./me-settings";
import { AuthError, authCall, connectProblem, DEVICES_UNAVAILABLE, devicesLine, disconnectProblem, type Devices } from "./account";
import { InlineTextField, SettingsCard, SettingsPage, SettingsRow, SettingsSection, SkeletonRows } from "./settings-page";
import { usePreviewTabs } from "@/features/files/preview-tabs";

const accountKeys = {
  accounts: ["account", "accounts"] as const,
  devices: ["account", "devices"] as const,
};

const MODES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

/**
 * W27, Account: the person's name and email, how they sign in (password, Google, Microsoft), the
 * theme and mode, and the devices they're signed in on, with the desktop app in a browser. All
 * through the Better Auth client; the theme and mode are this device's.
 */
export function AccountPage() {
  const { me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const providers = useQuery(authProvidersQuery());
  const accounts = useQuery({ queryKey: accountKeys.accounts, queryFn: () => authCall(authClient.listAccounts()) });
  const hasPassword = accounts.data?.some((account) => account.providerId === "credential") ?? false;
  const google = accounts.data?.find((account) => account.providerId === "google") ?? null;
  const microsoft = accounts.data?.find((account) => account.providerId === "microsoft") ?? null;
  const signsInWith = google ? "Google" : microsoft ? "Microsoft" : null;
  const [changingPassword, setChangingPassword] = useState(false);

  return (
    <SettingsPage title="Account">
      <SettingsSection title="Profile">
        <SettingsCard>
          <SettingsRow label="Name" htmlFor="account-name" height={52}>
            <InlineTextField
              id="account-name"
              value={me.user.name}
              // The API caps the length; its message shows under the field.
              maxLength={256}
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
              description={hasPassword ? undefined : signsInWith ? `Not set. You sign in with ${signsInWith}.` : "Not set. You sign in with an email code."}
              icon={SquareLock02Icon}
              height={52}
              controlWidth="auto"
            >
              {hasPassword ? (
                <Button variant="outline" onClick={() => setChangingPassword(true)}>
                  Change password
                </Button>
              ) : (
                <SetPasswordButton email={me.user.email} />
              )}
            </SettingsRow>
            {providers.data?.google ? <ProviderRow provider="google" email={me.user.email} accountId={google?.id ?? null} /> : null}
            {providers.data?.microsoft ? <ProviderRow provider="microsoft" email={me.user.email} accountId={microsoft?.id ?? null} /> : null}
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection title="Colleagues">
        <SettingsCard>
          <SuggestRow />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Agents">
        <SettingsCard>
          <EffortRow />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Appearance">
        <SettingsCard>
          <ColorThemeRow />
          <ModeRow />
          <PreviewTabsRow />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Devices">
        <SettingsCard>
          <DevicesRow />
          <DesktopAppRow />
        </SettingsCard>
      </SettingsSection>

      <ChangePasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
    </SettingsPage>
  );
}

/**
 * "Suggest me to colleagues on my domain" (`GET`/`PATCH /v1/me/settings`): on, onboarding offers
 * the person to people setting up a workspace on their verified domain (contracts/onboarding.md, "People").
 */
function SuggestRow() {
  const settings = useQuery(meSettingsQuery());
  const save = useSaveMeSettings();
  return (
    <SettingsRow
      label="Suggest me to colleagues on my domain"
      description="When someone at your company sets up a workspace, they can invite you."
      labelId="suggest-label"
      height={52}
      controlWidth="auto"
    >
      <Switch
        aria-labelledby="suggest-label"
        checked={settings.data?.suggestToColleagues ?? true}
        disabled={settings.isPending || settings.isError}
        onCheckedChange={(checked) => save.mutate({ suggestToColleagues: checked })}
      />
    </SettingsRow>
  );
}

/**
 * The person's own default effort for the built-in agent (contracts/model-routing.md, "Effort"):
 * a chat's last pick wins over it, and it wins over the workspace's default.
 */
function EffortRow() {
  const settings = useQuery(meSettingsQuery());
  const save = useSaveMeSettings();
  return (
    <SettingsRow label="Default effort" description="How hard the agent thinks when a chat or run doesn't say." labelId="effort-label" height={52}>
      <EffortSelect
        labelId="effort-label"
        value={settings.data?.defaultEffort ?? null}
        defaultLabel="Workspace default"
        disabled={settings.isPending || settings.isError}
        onChange={(defaultEffort) => save.mutate({ defaultEffort })}
      />
    </SettingsRow>
  );
}

/** Saves a change to the person's own settings, shown at once and put back if it fails. */
function useSaveMeSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MeSettingsInput) => saveMeSettings(input),
    onMutate: (input) => {
      const previous = queryClient.getQueryData<MeSettings>(meSettingsKey);
      if (previous) queryClient.setQueryData<MeSettings>(meSettingsKey, { ...previous, ...input });
      return { previous };
    },
    onError: (error, _value, context) => {
      if (context?.previous) queryClient.setQueryData(meSettingsKey, context.previous);
      toast.error("Couldn't save the setting", { description: error instanceof Error ? error.message : undefined });
    },
    onSuccess: (saved) => queryClient.setQueryData(meSettingsKey, saved),
  });
}

/** The problem a connect of `provider` came back with in this page's address, if any. */
function connectProblemFromUrl(provider: keyof typeof PROVIDERS, email: string): string | null {
  const query = new URLSearchParams(window.location.search);
  return query.get("via") === provider ? connectProblem(query.get("error"), PROVIDERS[provider].name, email) : null;
}

const PROVIDERS = {
  google: { name: "Google", mark: <GoogleMark /> },
  microsoft: { name: "Microsoft", mark: <MicrosoftMark /> },
} as const;

/**
 * Google or Microsoft, shown when the server offers it: connected as the account's email, or not.
 * Better Auth never disconnects the last way to sign in.
 */
function ProviderRow({ provider, email, accountId }: { provider: keyof typeof PROVIDERS; email: string; accountId: string | null }) {
  const { name, mark } = PROVIDERS[provider];
  const linked = accountId !== null;
  const queryClient = useQueryClient();
  // A connect that didn't finish comes back with Better Auth's ?error= and ?via=; said once, then cleared.
  const [problem, setProblem] = useState<string | null>(() => connectProblemFromUrl(provider, email));
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("via") !== provider) return;
    url.searchParams.delete("error");
    url.searchParams.delete("error_description");
    url.searchParams.delete("via");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [provider]);
  const connect = useMutation({
    mutationFn: () => {
      const back = new URL(window.location.href);
      back.searchParams.delete("error");
      back.searchParams.delete("via");
      const failed = new URL(back);
      failed.searchParams.set("via", provider);
      return authCall(authClient.linkSocial({ provider, callbackURL: back.toString(), errorCallbackURL: failed.toString() }));
    },
    onError: (error) => setProblem(error.message),
  });
  const disconnect = useMutation({
    mutationFn: () => authCall(authClient.unlinkAccount({ accountId: accountId ?? "" })),
    onSuccess: () => {
      setProblem(null);
      toast.success(`${name} disconnected`);
      void queryClient.invalidateQueries({ queryKey: accountKeys.accounts });
    },
    // Better Auth keeps the last way to sign in, and wants a recent sign-in to unlink at all.
    onError: (error) => setProblem(disconnectProblem(error, name)),
  });

  return (
    <SettingsRow
      label={name}
      // Linking needs the same email as the account (accountLinking), so it's the one shown.
      description={
        problem ? <span className="text-destructive">{problem}</span> : linked ? `Connected as ${email}` : "Not connected"
      }
      icon={
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
          {mark}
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

/** "Open in preview tabs" (on this device): a single click in the side panel opens a file or a chat in its pane's one preview tab. */
function PreviewTabsRow() {
  const [on, setOn] = usePreviewTabs();
  return (
    <SettingsRow
      label="Open in preview tabs"
      description="A single click on a file or a chat in the side panel opens it in one italic tab that the next click replaces. Double-click it, edit the file or write in the chat to keep it."
      labelId="preview-tabs-label"
      height={52}
      controlWidth="auto"
    >
      <Switch aria-labelledby="preview-tabs-label" checked={on} onCheckedChange={(checked) => setOn(checked)} />
    </SettingsRow>
  );
}

/** Light, dark or system: the same per-device choice as the user menu's Mode. Each theme has both. */
function ModeRow() {
  const { theme = "system", setTheme } = useTheme();
  return (
    <SettingsRow label="Mode" labelId="mode-label" height={52} controlWidth="auto">
      <Tabs value={theme} onValueChange={(value) => setTheme(String(value))}>
        <TabsList aria-labelledby="mode-label">
          {MODES.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </SettingsRow>
  );
}

/** How many devices are signed in, each named by the API, and signing the others out. */
function DevicesRow() {
  const queryClient = useQueryClient();
  const devices = useQuery({
    queryKey: accountKeys.devices,
    queryFn: () => api.request<Devices>("GET", "/v1/me/devices"),
  });
  const signOutOthers = useMutation({
    mutationFn: () => authCall(authClient.revokeOtherSessions()),
    onSuccess: () => {
      toast.success("Signed out your other devices");
      void queryClient.invalidateQueries({ queryKey: accountKeys.devices });
    },
    onError: (error) => toast.error("Couldn't sign out your other devices", { description: error.message }),
  });

  if (devices.isPending) return <SkeletonRows rows={1} height="h-[52px]" />;
  // Without the list, signing out the others still works, so the button stays.
  const line = devices.isError ? { ...DEVICES_UNAVAILABLE, others: null } : devicesLine(devices.data);
  return (
    <SettingsRow label={line.title} description={line.detail} height={52} controlWidth="auto">
      <Button
        variant="outline"
        disabled={line.others === 0}
        loading={signOutOthers.isPending}
        onClick={() => signOutOthers.mutate()}
      >
        Sign out other devices
      </Button>
    </SettingsRow>
  );
}

/**
 * In a browser, the desktop app for its OS: every workspace as a drive in Finder on the Mac, as a
 * folder elsewhere (features/desktop/mac-app.ts). Not in the app itself.
 */
function DesktopAppRow() {
  const offer = useDesktopAppOffer();
  if (!offer) return null;
  const what = offer.os === "macos" ? "Your workspaces as drives in Finder." : "Your workspaces as folders on your computer.";
  return (
    <SettingsRow
      label={offer.name}
      description={
        <>
          {what} {offer.needs}
          <DesktopAppLinks offer={offer} className="pt-0.5" />
        </>
      }
      height={52}
      controlWidth="auto"
    >
      <GetDesktopAppButton offer={offer} />
    </SettingsRow>
  );
}

/**
 * Someone who only signs in with Google sets a password from an emailed link, which also signs
 * them out everywhere (Better Auth's password reset).
 */
function SetPasswordButton({ email }: { email: string }) {
  const send = useMutation({
    mutationFn: () =>
      authCall(authClient.requestPasswordReset({ email, redirectTo: `${window.location.origin}/reset-password` })),
    onSuccess: () => toast.success("Check your email", { description: `We sent ${email} a link to set a password.` }),
    onError: (error) => toast.error("Couldn't send the link", { description: error.message }),
  });
  return (
    <Button variant="outline" loading={send.isPending} onClick={() => send.mutate()}>
      Set a password
    </Button>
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
      void queryClient.invalidateQueries({ queryKey: accountKeys.devices });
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
