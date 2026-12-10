import { useState, type RefObject } from "react";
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
import { buttonVariants } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, LockKeyIcon, SlidersHorizontalIcon, UserAdd01Icon, UserLock01Icon, UserMultiple02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * The composer's tools: who can see the chat (Access, through chat sharing:
 * contracts/chat-sharing.md) and "Use Private files" for this chat's runs (contracts/product-api.md,
 * "Runs and My files"). A dot on the trigger says one of them isn't the default: the chat is
 * shared, or the agent reads the person's own files. "Everyone in the workspace" waits for chat
 * sharing to have it.
 */

/** The chat's access, as the Tools menu shows and changes it. */
export interface AccessChoice {
  /** Only the person, or the people it's shared with. */
  state: "private" | "people";
  /** The people it's shared with, by name, for the line under "Specific people". */
  people: readonly string[];
  /** The person made the chat, so they decide who's in it; everyone else sees who is. */
  canManage: boolean;
  /** No chat yet: it can be shared once its first message makes it. */
  pending: boolean;
  /** Opens sharing: the share dialog for the person who made the chat, the people list for everyone else. */
  onShare: () => void;
  /** Takes everyone out, after asking. */
  onMakePrivate: () => Promise<void>;
}

export interface MyFilesChoice {
  on: boolean;
  onChange: (on: boolean) => void;
}

/** "Sam Taylor", "Sam Taylor and Dana Brooks", "Sam Taylor and 2 others". */
export function peopleLine(people: readonly string[]): string {
  if (people.length === 0) return "Pick who can see it";
  if (people.length === 1) return people[0]!;
  if (people.length === 2) return `${people[0]} and ${people[1]}`;
  return `${people[0]} and ${people.length - 1} others`;
}

export function ToolsMenu({
  access,
  myFiles,
  disabled,
  returnFocus,
}: {
  access: AccessChoice | null;
  myFiles: MyFilesChoice | null;
  disabled?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  if (!access && !myFiles) return null;
  const shared = access?.state === "people";
  const changed = shared || Boolean(myFiles?.on);
  const label = ["Tools", shared ? "shared" : null, myFiles?.on ? "using your Private files" : null].filter(Boolean).join(", ");

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                disabled={disabled}
                aria-label={label}
                className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "relative")}
              />
            }
          >
            <HugeiconsIcon icon={SlidersHorizontalIcon} strokeWidth={1.5} />
            {changed ? <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-2 ring-background" /> : null}
          </TooltipTrigger>
          <TooltipContent>Access and files</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side="top" align="start" className="w-72" finalFocus={returnFocus}>
          {access ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <HugeiconsIcon icon={shared ? UserMultiple02Icon : LockKeyIcon} strokeWidth={1.5} />
                <span className="shrink-0">Access</span>
                <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground">{shared ? `${access.people.length} ${access.people.length === 1 ? "person" : "people"}` : "Only you"}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72">
                <AccessItems access={access} onMakePrivate={() => setConfirming(true)} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {access && myFiles ? <DropdownMenuSeparator /> : null}
          {myFiles ? (
            <DropdownMenuCheckboxItem className="h-auto gap-2 py-1.5" checked={myFiles.on} onCheckedChange={(on) => myFiles.onChange(on === true)}>
              <span className="flex w-4 shrink-0 justify-center self-start pt-0.5">
                <HugeiconsIcon icon={UserLock01Icon} strokeWidth={1.5} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span>Use Private files</span>
                <span className="text-xs text-muted-foreground">The agent can read your own files. Only you see them.</span>
              </span>
            </DropdownMenuCheckboxItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {access ? (
        <AlertDialog open={confirming} onOpenChange={(open) => !pending && setConfirming(open)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Make this chat private?</AlertDialogTitle>
              <AlertDialogDescription>
                {peopleLine(access.people)} {access.people.length === 1 ? "loses" : "lose"} access to it. You can share it again later.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                loading={pending}
                onClick={() => {
                  if (pending) return;
                  setPending(true);
                  // The action doesn't close the dialog by itself: it closes once everyone is out.
                  access
                    .onMakePrivate()
                    .then(() => setConfirming(false))
                    .catch((error: unknown) => toast.error("Couldn't make the chat private", { description: error instanceof Error ? error.message : undefined }))
                    .finally(() => setPending(false));
                }}
              >
                Make private
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  );
}

function AccessItems({ access, onMakePrivate }: { access: AccessChoice; onMakePrivate: () => void }) {
  if (access.pending) {
    return (
      <DropdownMenuGroup>
        <DropdownMenuLabel>Who can see this chat</DropdownMenuLabel>
        <p className="px-1.5 pb-1.5 text-xs text-muted-foreground">Only you, for now. Share it once it has its first message.</p>
      </DropdownMenuGroup>
    );
  }
  const value = access.state;
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Who can see this chat</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (next === value) return;
            if (next === "private") onMakePrivate();
            else access.onShare();
          }}
        >
          <DropdownMenuRadioItem value="private" disabled={!access.canManage} className="h-auto gap-2 py-1.5">
            <span className="flex w-4 shrink-0 justify-center self-start pt-0.5">
              <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span>Only you</span>
              <span className="text-xs text-muted-foreground">Private to you</span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="people" disabled={!access.canManage} className="h-auto gap-2 py-1.5">
            <span className="flex w-4 shrink-0 justify-center self-start pt-0.5">
              <HugeiconsIcon icon={UserMultiple02Icon} strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span>Specific people</span>
              <span className="truncate text-xs text-muted-foreground">{peopleLine(access.people)}</span>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={access.onShare}>
        <HugeiconsIcon icon={access.canManage ? UserAdd01Icon : UserMultiple02Icon} strokeWidth={1.5} />
        {access.canManage ? "Share with people…" : "People in this chat"}
      </DropdownMenuItem>
    </>
  );
}
