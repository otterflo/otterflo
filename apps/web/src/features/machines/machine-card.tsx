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
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { Alert02Icon, CloudIcon, Delete02Icon, HugeiconsIcon, Login01Icon, Logout01Icon } from "@otterflo/ui/lib/icons";
import { CardHead, CardStrip, SettingsCard } from "@/features/settings/settings-page";
import type { Machine } from "./types";
import { accountLine, activityLine, expiryWarning, goneLine, MACHINE_NAME, maySignIn, POWERED_BY, stateWord, type StateTone } from "./words";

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

const TAG: Record<StateTone, TagTone> = { ok: "green", busy: "gray", wait: "amber", off: "gray" };

function MachineMark() {
  return (
    <span aria-hidden className="flex size-10 items-center justify-center rounded-lg bg-chip text-chip-foreground">
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.5} className="size-5" />
    </span>
  );
}

/** No machine yet, or one that went: what it is, and Set up. */
export function MachineSetUp({ gone, offered, onSetUp, busy, error }: { gone: Machine | null; offered: boolean; onSetUp: () => void; busy: boolean; error?: string | null }) {
  return (
    <SettingsCard>
      <CardHead
        mark={<MachineMark />}
        title={gone ? "Your cloud machine is gone" : "Run Claude Code on your own Claude plan, in the cloud"}
        line={
          gone
            ? goneLine(gone)
            : "A machine of your own in Otterflo cloud, where you sign in to Claude yourself. Your chats and tasks run there on your plan, while your computer is off. Only you can use it."
        }
        action={
          offered ? (
            <Button onClick={onSetUp} loading={busy}>
              Set up
            </Button>
          ) : null
        }
      />
      {error ? (
        <CardStrip tone="red" icon={Alert02Icon} role="alert">
          {error}
        </CardStrip>
      ) : null}
      <CardStrip>{POWERED_BY}</CardStrip>
    </SettingsCard>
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
    <SettingsCard>
      <CardHead
        mark={<MachineMark />}
        title={MACHINE_NAME}
        status={
          <Tag tone={TAG[state.tone]} icon={state.tone === "busy" ? <Spinner variant="current" className="size-3" /> : undefined}>
            {state.text}
          </Tag>
        }
        line={
          <>
            {accountLine(machine)}
            {activity ? <span className="block">{activity}</span> : null}
          </>
        }
        action={
          maySignIn(machine, now) ? (
            <Button onClick={actions.onSignIn} loading={actions.busy === "sign-in"}>
              <HugeiconsIcon icon={Login01Icon} strokeWidth={1.75} data-icon="inline-start" />
              {signedIn ? "Sign in again" : "Sign in to Claude"}
            </Button>
          ) : machine.signIn === "signing_in" ? (
            <Button variant="outline" onClick={actions.onSignIn}>
              Open the sign-in
            </Button>
          ) : null
        }
      />
      {/* What only the workspace can turn back on is told quietly; signing in again waits for this person. */}
      {machine.off ? (
        <CardStrip icon={Alert02Icon}>{machine.off.message}</CardStrip>
      ) : warning ? (
        <CardStrip>
          <span className="flex items-start gap-2.5 text-foreground">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-4 shrink-0 text-warning" />
            {warning}
          </span>
        </CardStrip>
      ) : null}
      <CardStrip
        action={
          <>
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
          </>
        }
      >
        {POWERED_BY}
        {machine.claudeCodeVersion ? ` · Claude Code ${machine.claudeCodeVersion}` : ""}
      </CardStrip>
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
    </SettingsCard>
  );
}
