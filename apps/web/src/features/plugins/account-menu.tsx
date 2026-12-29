import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, AiChat02Icon, HugeiconsIcon, Login03Icon, PencilEdit02Icon, RefreshIcon, RepeatIcon, Unlink03Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { plural } from "@/features/chats/format";
import { NEW_CHAT_KEY, PageKey, useInNewChat } from "@/features/tools/new-chat-key";
import { RenameDialog } from "@/features/tools/rename-dialog";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { ACCOUNT_NAME_MAX } from "./account-name";
import { catalogQuery, pluginsApi, useDisconnectAccount, useUpdateAccount } from "./api";
import { ConnectDialog, type ConnectStart } from "./connect-dialog";
import { reconnectBlock } from "./format";
import { openBlankTab } from "./hand-off";
import { verdict } from "./imap";
import type { RoutineIdeas } from "./start-routines";
import type { Account } from "./types";

/*
 * What can be done with an account besides its rules: the page's ···, and the windows it opens. The page's
 * own "Sign in again" and "Test again" are the same acts, so both come from `useAccountActs`.
 */

const icon = (of: IconSvgElement) => <HugeiconsIcon icon={of} strokeWidth={1.5} aria-hidden />;

export interface AccountActs {
  /** A mailbox that this server talks to itself. It has no page to sign in on: its password is tested instead. */
  direct: boolean;
  /** Why nobody can sign in to it again now. */
  blocked: string | null;
  /** On the click itself: a tab that is opened later is blocked. */
  signInAgain: () => void;
  test: () => void;
  testing: boolean;
  rename: () => void;
  disconnect: () => void;
  /** Their windows, once on the page. */
  dialogs: ReactNode;
}

export function useAccountActs(account: Account): AccountActs {
  const { workspace } = useActiveWorkspace();
  const direct = account.via === "direct";
  const [signingIn, setSigningIn] = useState<ConnectStart | null>(null);
  const [open, setOpen] = useState<"rename" | "disconnect" | null>(null);
  const update = useUpdateAccount(workspace.id);
  // An app that isn't in the catalog now has no page to sign in on.
  const catalog = useQuery({ ...catalogQuery(workspace.id), enabled: !direct && account.canManage });
  const test = useMutation({
    mutationFn: () => pluginsApi.test(account.id),
    onSuccess: (result) =>
      result.ok ? toast.success("All good", { description: "Signed in, found the inbox and can send." }) : toast.error("A check failed", { description: verdict(result).text }),
    onError: (error) => toast.error("The test didn’t run", { description: failureText(error, "Try again in a moment.") }),
  });
  return {
    direct,
    blocked: direct ? null : reconnectBlock(account, catalog.data),
    signInAgain: () => setSigningIn({ kind: "reconnect", account, tab: openBlankTab() }),
    test: () => test.mutate(),
    testing: test.isPending,
    rename: () => setOpen("rename"),
    disconnect: () => setOpen("disconnect"),
    dialogs: account.canManage ? (
      <>
        <ConnectDialog start={signingIn} onClose={() => setSigningIn(null)} />
        <RenameDialog
          open={open === "rename"}
          onClose={() => setOpen(null)}
          title="Rename this account"
          name={account.name}
          maxLength={ACCOUNT_NAME_MAX}
          // The API knows the other names here, and says what is wrong with one.
          problem={() => null}
          onRename={(name) => update.mutateAsync({ accountId: account.id, patch: { name } })}
        />
        <DisconnectDialog account={account} open={open === "disconnect"} onClose={() => setOpen(null)} />
      </>
    ) : null,
  };
}

/** One more account of the app, as the page offers it to this person. */
export interface AnotherAccount {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export function AccountMenu({ account, acts, ideas, another }: { account: Account; acts: AccountActs; ideas: RoutineIdeas; another: readonly AnotherAccount[] }) {
  const platform = useKbdPlatform();
  const inNewChat = useInNewChat(`Use ${account.name} to `);
  const usable = account.status === "connected";
  const starts = usable && ideas.ideas.length > 0;
  return (
    <>
      {usable ? <PageKey keys={NEW_CHAT_KEY} onPress={inNewChat} /> : null}
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="min-w-56">
          {usable ? (
            <DropdownMenuItem onClick={inNewChat}>
              {icon(AiChat02Icon)}
              Use in a new chat
              <DropdownMenuShortcut>{formatShortcut(NEW_CHAT_KEY, platform)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          {starts ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {icon(RepeatIcon)}
                Start a routine
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {ideas.ideas.map((idea) => (
                  <DropdownMenuItem key={idea.id} disabled={ideas.using !== null} onClick={() => ideas.use(idea)}>
                    {idea.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {account.canManage ? (
            <>
              <DropdownMenuItem onClick={acts.rename}>
                {icon(PencilEdit02Icon)}
                Rename
              </DropdownMenuItem>
              {acts.direct ? (
                <DropdownMenuItem disabled={acts.testing} onClick={acts.test}>
                  {icon(RefreshIcon)}
                  Test again
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem disabled={acts.blocked !== null} onClick={acts.signInAgain}>
                  {icon(Login03Icon)}
                  Sign in again
                </DropdownMenuItem>
              )}
            </>
          ) : null}
          {another.length > 0 && (usable || account.canManage) ? <DropdownMenuSeparator /> : null}
          <AnotherAccountItems another={another} />
          <DropdownMenuSeparator />
          <RefreshMenuItem />
          {account.canManage ? (
            <DropdownMenuItem variant="destructive" onClick={acts.disconnect}>
              {icon(Unlink03Icon)}
              Disconnect
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** "Connect another Slack", as items of a menu. */
export function AnotherAccountItems({ another }: { another: readonly AnotherAccount[] }) {
  return another.map(({ label, onClick, disabled }) => (
    <DropdownMenuItem key={label} disabled={disabled} onClick={onClick}>
      {icon(Add01Icon)}
      {label}
    </DropdownMenuItem>
  ));
}

/** Says which routines pause: they are what a person forgets. */
export function disconnectWords(routines: Account["routinesUsing"]): string {
  if (routines.length === 0) return "Agents stop using it now, and what waits for a yes on it is canceled.";
  const names = routines.slice(0, 3).map(({ name }) => `“${name}”`);
  const more = routines.length - names.length;
  return `Agents stop using it now. ${plural(routines.length, "routine pauses", "routines pause")}: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}. ${routines.length === 1 ? "Its owner gets" : "Their owners get"} an Inbox item.`;
}

function DisconnectDialog({ account, open, onClose }: { account: Account; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const disconnect = useDisconnectAccount(workspace.id);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {account.name}?</AlertDialogTitle>
          <AlertDialogDescription>{disconnectWords(account.routinesUsing)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            shortcut="mod+backspace"
            loading={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(account.id, {
                onSuccess: ({ pausedRoutines }) => {
                  onClose();
                  toast.success(`${account.name} is disconnected`, { description: pausedRoutines.length ? `${plural(pausedRoutines.length, "routine", "routines")} paused.` : undefined });
                  void navigate({ ...at.plugins(), search: { tab: "connected" } });
                },
                onError: (error) => toast.error("Couldn’t disconnect it", { description: failureText(error, "Try again in a moment.") }),
              })
            }
          >
            Disconnect
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
