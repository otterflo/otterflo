import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { LoadError, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { useForgetMachine, useMyMachine, useSetUpMachine, useSignIn, useSignOut } from "./api";
import { MachineCard, MachineSetUp, type MachineActions } from "./machine-card";
import { apiTerminalLink, SignInTerminal } from "./sign-in-terminal";
import type { TerminalRef } from "./types";
import { maySignIn } from "./words";

/*
 * Settings › Cloud machine (contracts/agent-runs.md, "A person's cloud machine"): the person's own
 * machine in this workspace, Claude Code on their own Claude plan. The card, and while signing in,
 * Claude's own sign-in in a terminal in its place.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

export function MachinePage() {
  const { workspace } = useActiveWorkspace();
  const mine = useMyMachine(workspace.id);
  const setUp = useSetUpMachine(workspace.id);
  const signIn = useSignIn(workspace.id);
  const signOut = useSignOut(workspace.id);
  const forget = useForgetMachine(workspace.id);
  const [terminal, setTerminal] = useState<TerminalRef | null>(null);
  const machine = mine.data?.machine ?? null;
  const live = machine && machine.state !== "gone" ? machine : null;
  const search = useSearch({ strict: false }) as { signIn?: boolean };
  const navigate = useNavigate();
  const asked = useRef(false);

  const actions: MachineActions | null = live
    ? {
        onSetUp: () => undefined,
        onSignIn: () =>
          signIn.mutate(live.id, {
            onSuccess: (opened) => setTerminal(opened),
            onError: (error) => toast.error("Couldn't start the sign-in", { description: errorText(error) }),
          }),
        onSignOut: () =>
          signOut.mutate(live.id, {
            onSuccess: () => toast.success("Signing out of Claude in your cloud machine"),
            onError: (error) => toast.error("Couldn't sign out", { description: errorText(error) }),
          }),
        onForget: () =>
          forget.mutate(live.id, {
            onSuccess: () => toast.success("Your cloud machine is being deleted"),
            onError: (error) => toast.error("Couldn't forget it", { description: errorText(error) }),
          }),
        busy: signIn.isPending ? "sign-in" : signOut.isPending ? "sign-out" : forget.isPending ? "forget" : null,
      }
    : null;

  // The picker's "Sign in to Claude…": once the machine is known, its sign-in starts at once.
  useEffect(() => {
    if (!search.signIn || asked.current || !live || !actions) return;
    asked.current = true;
    void navigate({ to: ".", search: {}, replace: true });
    if (maySignIn(live) || live.signIn === "signing_in") actions.onSignIn();
  }, [search.signIn, live, actions, navigate]);

  return (
    <SettingsPage
      title={terminal ? "Sign in to Claude" : "Cloud machine"}
      description={terminal ? "In your cloud machine, with Claude's own sign-in. Otterflo never sees your password or keeps your sign-in." : "Claude Code on your own Claude plan, in a machine of your own. Only you can use it."}
    >
      {mine.isError ? (
        <LoadError error={mine.error} onRetry={() => void mine.refetch()} />
      ) : !mine.data ? (
        <SkeletonRows rows={2} height="h-16" />
      ) : terminal && live ? (
        <SignInTerminal
          link={apiTerminalLink(live.id, terminal.id)}
          expiresAt={terminal.expiresAt}
          onDone={() => {
            setTerminal(null);
            void mine.refetch();
          }}
        />
      ) : live && actions ? (
        <SettingsSection title="Your cloud machine" aside={workspace.name}>
          <MachineCard machine={live} actions={actions} />
        </SettingsSection>
      ) : mine.data.offered || machine ? (
        <SettingsSection title="Your cloud machine" aside={workspace.name}>
          <MachineSetUp
            gone={machine}
            offered={mine.data.offered}
            busy={setUp.isPending}
            error={setUp.error ? errorText(setUp.error) : null}
            onSetUp={() => setUp.mutate(undefined)}
          />
        </SettingsSection>
      ) : (
        <p className="text-sm text-muted-foreground">This server doesn't offer cloud machines.</p>
      )}
    </SettingsPage>
  );
}
