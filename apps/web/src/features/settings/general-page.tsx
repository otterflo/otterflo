import { useQuery } from "@tanstack/react-query";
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
import { Copy01Icon, HugeiconsIcon, InformationCircleIcon, Logout03Icon } from "@otterflo/ui/lib/icons";
import { useSetActiveWorkspace } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { slugProblem } from "@/features/onboarding/workspace-form";
import { settingsMembersQuery, useRemoveMember, useUpdateWorkspace } from "./api";
import { canManageWorkspace } from "./permissions";
import { InlineTextField, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "./settings-page";

/** W26, General: the workspace's name, short name and ID, and leaving it. */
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
          <SettingsRow label="Name" htmlFor="workspace-name">
            <InlineTextField
              id="workspace-name"
              value={workspace.name}
              disabled={!manage}
              maxLength={64}
              autoComplete="organization"
              validate={(next) => (!next ? "Name your workspace." : null)}
              onSave={async (name) => {
                await update.mutateAsync({ name });
                toast.success("Name saved");
              }}
            />
          </SettingsRow>
          <SettingsRow
            label="Short name"
            description="Lowercase letters, numbers and dashes"
            htmlFor="workspace-slug"
            height={52}
          >
            <InlineTextField
              id="workspace-slug"
              value={workspace.slug}
              disabled={!manage}
              mono
              maxLength={48}
              normalize={(draft) => draft.trim().toLowerCase()}
              validate={slugProblem}
              onSave={async (slug) => {
                try {
                  await update.mutateAsync({ slug });
                  toast.success("Short name saved");
                } catch (error) {
                  if (isApiError(error, "conflict")) throw new Error(`“${slug}” is taken. Try another.`);
                  throw error;
                }
              }}
            />
          </SettingsRow>
          <SettingsRow label="Workspace ID" description="For scripts and API calls" height={52}>
            <div className="flex h-7 items-center justify-between gap-2 rounded-md bg-muted pr-1 pl-2.5">
              <code className="min-w-0 truncate font-mono text-xs text-foreground">{workspace.id}</code>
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
        {!manage ? <p className="px-1 pt-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
      </SettingsSection>

      <SettingsSection title="Leave workspace">
        <SettingsCard>
          <div className="flex items-center gap-3 px-3.5 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium">Leave {workspace.name}</span>
              <span className="text-xs text-muted-foreground">
                You lose its files, chats and tasks, and your API keys for it stop working.
              </span>
            </div>
            <Button
              variant="outline"
              disabled={onlyOwner}
              onClick={() => setLeaving(true)}
              className="text-destructive"
            >
              Leave workspace
            </Button>
          </div>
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
    <p className="flex items-center gap-1.5 px-1 pt-1 text-xs text-muted-foreground">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
      {message ? (
        <span>
          {message}{" "}
          <Link to="/settings/members" className={membersLink}>
            Open Members
          </Link>
        </span>
      ) : (
        <span>
          You're the only owner. Make someone else an owner on{" "}
          <Link to="/settings/members" className={membersLink}>
            Members
          </Link>{" "}
          before you leave.
        </span>
      )}
    </p>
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
  const leave = useRemoveMember(workspaceId);
  const setActive = useSetActiveWorkspace();
  const busy = leave.isPending || setActive.isPending;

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
    try {
      await setActive.mutateAsync(next);
    } finally {
      toast.success(`You left ${workspaceName}`);
      void navigate({ to: "/", search: {} });
    }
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
