import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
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
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Copy01Icon, HugeiconsIcon, InformationCircleIcon, Logout03Icon, Shield01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isApiError } from "@/lib/http/errors";
import { WorkspaceUrlField } from "@/features/workspaces/address-field";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { settingsMembersQuery, useRemoveMember, useUpdateWorkspace } from "./api";
import { canManageWorkspace } from "./permissions";
import { InlineTextField, ManagersNote, PageNote, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "./settings-page";

/** W26 and W88, General: the workspace's name, its URL and ID, and leaving it. */
export function GeneralPage() {
  const { workspace } = useActiveWorkspace();
  // A fresh page for each workspace, so switching never carries one's edits to another.
  return <GeneralForm key={workspace.id} />;
}

function GeneralForm() {
  const { me, workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const update = useUpdateWorkspace(workspace.id);
  const members = useQuery(settingsMembersQuery(workspace.id));
  const [leaving, setLeaving] = useState(false);
  // The API's own words when it refused to let the last owner leave (409 last_owner).
  const [refusal, setRefusal] = useState<string | null>(null);
  const owners = members.data?.filter((member) => member.role === "owner").length;
  const onlyOwner = refusal !== null || (workspace.role === "owner" && owners === 1);

  return (
    <SettingsPage title="General">
      <SettingsSection title="Workspace">
        <SettingsCard>
          <SettingsRow label="Name" htmlFor={manage ? "workspace-name" : undefined}>
            {manage ? (
              <InlineTextField
                id="workspace-name"
                value={workspace.name}
                maxLength={64}
                autoComplete="organization"
                validate={(next) => (!next ? "Name your workspace." : null)}
                onSave={async (name) => {
                  await update.mutateAsync({ name });
                  toast.success("Name saved");
                }}
              />
            ) : (
              <span {...CUT} onPointerEnter={showCutText} className="truncate px-2.5 text-sm @max-[620px]/page:px-0">
                {workspace.name}
              </span>
            )}
          </SettingsRow>
          <SettingsRow
            label="Workspace URL"
            htmlFor={manage ? "workspace-url" : undefined}
            controlWidth="auto"
            description={
              <span className="flex flex-col gap-1">
                <span>Every link to a file, chat, task or invite carries it.</span>
                {/* A member reads it under the card, for all of it. */}
                {manage ? (
                  <span className="flex items-center gap-1">
                    <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
                    Owners and admins
                  </span>
                ) : null}
              </span>
            }
          >
            <div className="w-[420px] max-w-full *:w-full">
              <WorkspaceUrlField workspace={workspace} manage={manage} save={(slug) => update.mutateAsync({ slug })} />
            </div>
          </SettingsRow>
          <SettingsRow label="Workspace ID" description="For scripts and API calls" height={52}>
            <div className="flex h-7 items-center justify-between gap-2 rounded-md bg-muted pr-1 pl-2.5">
              <code className="min-w-0 truncate text-xs text-foreground">{workspace.id}</code>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Copy the workspace ID"
                className="size-[22px]"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(workspace.id)
                    .then(() => toast.success("Workspace ID copied"))
                    .catch(() => toast.error("Couldn't copy the workspace ID"));
                }}
              >
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
              </Button>
            </div>
          </SettingsRow>
        </SettingsCard>
        {!manage ? <ManagersNote /> : null}
      </SettingsSection>

      <SettingsSection title="Leave workspace">
        <SettingsCard>
          <SettingsRow
            label={`Leave ${workspace.name}`}
            description="You lose its files, chats and tasks, and your API keys for it stop working."
            controlWidth="auto"
          >
            <Button variant="outline" disabled={onlyOwner} onClick={() => setLeaving(true)} className="text-destructive">
              Leave workspace
            </Button>
          </SettingsRow>
        </SettingsCard>
        {onlyOwner ? <LastOwnerNote message={refusal} /> : null}
      </SettingsSection>

      <LeaveDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        onLastOwner={(message) => setRefusal(message)}
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        userId={me.user.id}
        otherWorkspaceIds={me.workspaces.filter((item) => item.id !== workspace.id).map((item) => item.id)}
      />
    </SettingsPage>
  );
}

const membersLink = "font-medium text-link hover:underline focus-visible:underline";

/**
 * Why the last owner can't leave, under the card. With `message` (the API's refusal), its words
 * and a link to Members; without, the board's sentence.
 */
export function LastOwnerNote({ message }: { message?: string | null }) {
  return (
    <PageNote icon={InformationCircleIcon}>
      {message ? (
        <>
          {message}{" "}
          <Link {...at.settings("members")} className={membersLink}>
            Open Members
          </Link>
        </>
      ) : (
        <>
          You're the only owner. Make someone else an owner on{" "}
          <Link {...at.settings("members")} className={membersLink}>
            Members
          </Link>{" "}
          before you leave.
        </>
      )}
    </PageNote>
  );
}

/**
 * Leaving: the person removes themselves, then moves to another workspace, or to "Create your
 * workspace" when it was their last.
 */
function LeaveDialog({
  open,
  onClose,
  onLastOwner,
  workspaceId,
  workspaceName,
  userId,
  otherWorkspaceIds,
}: {
  open: boolean;
  onClose: () => void;
  /** The API refused: this is the last owner. Its message, to show under the card. */
  onLastOwner: (message: string) => void;
  workspaceId: string;
  workspaceName: string;
  userId: string;
  otherWorkspaceIds: string[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const leave = useRemoveMember(workspaceId);
  const [moving, setMoving] = useState(false);
  const busy = leave.isPending || moving;

  async function confirm() {
    try {
      await leave.mutateAsync(userId);
    } catch (error) {
      onClose();
      if (isApiError(error, "last_owner")) onLastOwner(error.message);
      else toast.error(`Couldn't leave ${workspaceName}`, { description: error instanceof Error ? error.message : undefined });
      return;
    }
    const next = otherWorkspaceIds[0];
    if (!next) {
      // No workspace left: a fresh load of "Create your workspace", so nothing still shows this one.
      window.location.assign("/onboarding");
      return;
    }
    setMoving(true);
    toast.success(`You left ${workspaceName}`);
    await openWorkspace(queryClient, navigate, next).finally(() => setMoving(false));
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Logout03Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Leave {workspaceName}?</AlertDialogTitle>
          <AlertDialogDescription>
            You lose its files, chats and tasks, and your API keys for it stop working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={busy} onClick={() => void confirm()}>
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
