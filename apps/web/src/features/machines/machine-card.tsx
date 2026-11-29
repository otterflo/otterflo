import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Alert02Icon, CloudIcon, Delete02Icon, HugeiconsIcon, Login01Icon, Logout01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Machine } from "./types";
import { accountLine, activityLine, expiryWarning, goneLine, MACHINE_NAME, maySignIn, POWERED_BY, stateWord } from "./words";

/*
 * The cloud machine's card (contracts/agent-runs.md, "A person's cloud machine"): its state, the
 * Claude account it's signed in to, and what the person can do with it: set it up, sign in, sign
 * out, forget it. Presentational: the page passes the machine and the actions.
 */

export interface MachineActions {
  onSetUp: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onForget: () => void;
  busy?: "set-up" | "sign-in" | "sign-out" | "forget" | null;
}

/** The machine's mark: a cloud, with a dot for its state. */
export function MachineMark({ tone }: { tone: "ok" | "wait" | "off" }) {
  return (
    <span aria-hidden className="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.5} className="size-[18px]" />
      <span
        className={cn(
          "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background",
          tone === "ok" ? "bg-success" : tone === "wait" ? "bg-warning" : "bg-muted-foreground/60",
        )}
      />
    </span>
  );
}

/** No machine yet, or one that went: what it is, and Set up. */
export function MachineSetUp({ gone, offered, onSetUp, busy, error }: { gone: Machine | null; offered: boolean; onSetUp: () => void; busy: boolean; error?: string | null }) {
  return (
    <div className="flex flex-col rounded-xl border border-border">
      <div className="flex items-start gap-3 px-3.5 py-3.5">
        <MachineMark tone="off" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium text-foreground">{gone ? "Your cloud machine is gone" : "Run Claude Code on your own Claude plan, in the cloud"}</span>
          <span className="text-xs text-muted-foreground">
            {gone
              ? goneLine(gone)
              : "A machine of your own in Otterflo cloud, where you sign in to Claude yourself. Your chats and tasks run there on your plan, while your computer is off. Only you can use it."}
          </span>
          {error ? (
            <span role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
              {error}
            </span>
          ) : null}
        </div>
        {offered ? (
          <Button size="sm" onClick={onSetUp} loading={busy}>
            Set up
          </Button>
        ) : null}
      </div>
      <div className="border-t border-border px-3.5 py-2 text-2xs text-muted-foreground">{POWERED_BY}</div>
    </div>
  );
}

/** A machine that lasts: its state, account and actions. */
export function MachineCard({ machine, actions, now = new Date() }: { machine: Machine; actions: MachineActions; now?: Date }) {
  const [forgetting, setForgetting] = useState(false);
  const state = stateWord(machine);
  const warning = expiryWarning(machine, now);
  const activity = machine.off ? null : activityLine(machine);
  const signedIn = machine.signIn === "signed_in";
  const runsGoing = machine.runs.length > 0;
  return (
    <div className="flex flex-col rounded-xl border border-border">
      <div className="flex min-h-[64px] items-start gap-3 px-3.5 py-3">
        <MachineMark tone={state.tone} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-medium text-foreground">{MACHINE_NAME}</span>
            <span className={cn("flex shrink-0 items-center gap-1 text-xs", state.tone === "ok" ? "text-success" : state.tone === "wait" ? "text-warning" : "text-muted-foreground")}>
              {machine.state === "creating" || machine.state === "resuming" || machine.signIn === "signing_in" ? <Spinner variant="current" className="size-3" /> : null}
              {state.text}
            </span>
          </span>
          <span className="truncate text-xs text-foreground">{accountLine(machine)}</span>
          {activity ? <span className="text-xs text-muted-foreground">{activity}</span> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {maySignIn(machine, now) ? (
            <Button size="sm" onClick={actions.onSignIn} loading={actions.busy === "sign-in"}>
              <HugeiconsIcon icon={Login01Icon} strokeWidth={1.75} data-icon="inline-start" />
              {signedIn ? "Sign in again" : "Sign in to Claude"}
            </Button>
          ) : null}
          {machine.signIn === "signing_in" ? (
            <Button size="sm" variant="outline" onClick={actions.onSignIn}>
              Open the sign-in
            </Button>
          ) : null}
        </div>
      </div>
      {machine.off ? (
        <Notice tone="warn">{machine.off.message}</Notice>
      ) : warning ? (
        <Notice tone="warn">{warning}</Notice>
      ) : null}
      <div className="flex items-center gap-1.5 border-t border-border px-3.5 py-2">
        <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
          {POWERED_BY}
          {machine.claudeCodeVersion ? ` · Claude Code ${machine.claudeCodeVersion}` : ""}
        </span>
        {signedIn && !machine.off ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={actions.onSignOut}
            loading={actions.busy === "sign-out"}
            disabled={runsGoing}
            title={runsGoing ? "Runs are going on your cloud machine. Sign out once they end." : undefined}
          >
            <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Sign out
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setForgetting(true)} disabled={machine.state === "creating"}>
          <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} data-icon="inline-start" />
          Forget this machine
        </Button>
      </div>
      <AlertDialog open={forgetting} onOpenChange={setForgetting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="text-destructive">
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>Forget your cloud machine?</AlertDialogTitle>
            <AlertDialogDescription>
              {runsGoing ? "The runs going on it end. " : ""}It signs out of Claude, then is deleted with its disk, its conversations and what was installed in it. You can set up a new
              one later and sign in again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              loading={actions.busy === "forget"}
              onClick={() => {
                actions.onForget();
                setForgetting(false);
              }}
            >
              Forget machine
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn"; children: React.ReactNode }) {
  return (
    <div className={cn("flex items-start gap-2 border-t border-border px-3.5 py-2.5 text-xs", tone === "warn" ? "bg-warning/10 text-foreground" : "")}>
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
      <span>{children}</span>
    </div>
  );
}
