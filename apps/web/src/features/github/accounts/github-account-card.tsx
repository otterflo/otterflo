import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { HugeiconsIcon, InformationCircleIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { PersonAvatar } from "@/features/settings/settings-page";
import type { GithubAccount, GithubAccountConnection } from "./types";
import {
  AGENTS_FOOTER,
  CARD_DESCRIPTION,
  RECONNECT_TEXT,
  connectedOnText,
  disconnectQuestion,
  githubCardState,
  unavailableText,
} from "./words";

/** G5's status chip: 24 high, round, 12px medium, a 13px icon. */
const CHIP = "h-6 gap-1.5 rounded-full pr-2.5 pl-2 text-[12px] leading-4 has-data-[slot=badge-indicator]:pl-2 [&>svg]:size-[13px]!";

/**
 * Settings › Connected accounts' GitHub card (G5, contracts/github-accounts.md, "Web"): GitHub's
 * mark on a white square, its name and what connecting does, then by state: Connected (the chip,
 * the account with Disconnect, and the agents' footer), Not connected (Connect GitHub), Needs
 * reconnecting (the amber chip and Connect again), Not available (the reason, no button). While
 * `POST …/connect` answers, the button spins.
 */
export function GithubAccountCard({
  account,
  personName,
  connecting,
  onConnect,
  disconnecting,
  onDisconnect,
  now,
}: {
  account: GithubAccount;
  /** The signed-in person's display name, for the App's "… via Otterflo". */
  personName: string;
  connecting: boolean;
  onConnect: () => void;
  disconnecting: boolean;
  /** Resolves once disconnected; a failure leaves the question open (the caller says why). */
  onDisconnect: () => Promise<unknown>;
  now?: Date;
}) {
  const state = githubCardState(account);
  const connection = account.connection;
  const [confirming, setConfirming] = useState(false);

  return (
    <section aria-label="GitHub" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3.5 px-5 py-[18px]">
        <GithubSquare />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-[15px] leading-5 font-semibold text-foreground">GitHub</h2>
          <p className="text-xs text-muted-foreground">{CARD_DESCRIPTION}</p>
        </div>
        {state === "connected" ? (
          <Badge variant="success" indicator={false} className={`${CHIP} bg-success/10 dark:bg-success/12`}>
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.4} aria-hidden />
            Connected
          </Badge>
        ) : state === "needs_reconnect" ? (
          <Badge variant="warning" className={`${CHIP} bg-warning/10 dark:bg-warning/12`}>
            Needs attention
          </Badge>
        ) : state === "not_connected" ? (
          <Button loading={connecting} onClick={onConnect}>
            Connect GitHub
          </Button>
        ) : null}
      </div>

      {state === "connected" && connection ? (
        <>
          <AccountRow connection={connection} line={connectedOnText(connection.connectedAt, now)}>
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              Disconnect
            </Button>
          </AccountRow>
          <div className="flex items-center gap-2.5 border-t border-border bg-sidebar px-5 py-[11px]">
            <OtterMark variant="tile" size={16} />
            <p className="text-xs text-muted-foreground">{AGENTS_FOOTER}</p>
          </div>
        </>
      ) : null}

      {state === "needs_reconnect" && connection ? (
        <AccountRow connection={connection} line={RECONNECT_TEXT}>
          <Button loading={connecting} onClick={onConnect}>
            Connect again
          </Button>
        </AccountRow>
      ) : null}

      {state === "unavailable" ? (
        <div className="flex items-center gap-2.5 border-t border-border bg-sidebar px-5 py-[11px]">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">{unavailableText(account.reason)}</p>
        </div>
      ) : null}

      <DisconnectGithubDialog
        open={confirming}
        pending={disconnecting}
        personName={personName}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void onDisconnect().then(() => setConfirming(false), () => undefined)}
      />
    </section>
  );
}

/** The card while `GET /v1/me/github` answers: its first row's shape. */
export function GithubAccountCardSkeleton() {
  return (
    <div aria-hidden className="flex items-center gap-3.5 rounded-xl border border-border px-5 py-[18px]">
      <Skeleton className="size-10 rounded-lg" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-2.5 w-80" />
      </div>
    </div>
  );
}

/** GitHub's mark, 22, on a 40 square with a hairline and radius 10. */
function GithubSquare() {
  return (
    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border">
      <ProviderTile provider="github" size={22} />
    </span>
  );
}

/** The account: its avatar (initials without one), the login, a gray line, and the row's button. */
function AccountRow({ connection, line, children }: { connection: GithubAccountConnection; line: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t border-border py-3 pr-4 pl-5">
      <PersonAvatar name={connection.name ?? connection.login} image={connection.avatarUrl} />
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="truncate text-sm font-medium text-foreground">{connection.login}</span>
        <span className="text-[12px] leading-4 text-muted-foreground">{line}</span>
      </div>
      {children}
    </div>
  );
}

/**
 * "Disconnect GitHub?" (contracts/github-accounts.md, "Web"): Cancel (Esc) closes it and changes
 * nothing; the destructive Disconnect calls `onConfirm`, and the caller closes it when done
 * (`AlertDialogAction` doesn't close by itself).
 */
export function DisconnectGithubDialog({
  open,
  pending,
  personName,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  pending: boolean;
  personName: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect GitHub?</AlertDialogTitle>
          <AlertDialogDescription>{disconnectQuestion(personName)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={pending} onClick={onConfirm}>
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
